//! Remembers the main window's size and position (PROMPT.md §11.1) in
//! `%APPDATA%\Nocturne\window.json`. They're restored when the window is
//! created, if that place is still on a connected monitor, and saved when the
//! window closes. Physical pixels throughout; a maximized window keeps its
//! normal size for when it's restored.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{PhysicalPosition, PhysicalSize, Runtime, WebviewWindow, WindowEvent};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
}

/// A monitor's area in physical pixels.
#[derive(Clone, Copy, Debug)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub fn load(path: &Path) -> Option<Bounds> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

pub fn save(path: &Path, bounds: &Bounds) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let json = serde_json::to_string_pretty(bounds).map_err(std::io::Error::other)?;
    std::fs::write(path, json)
}

/// Whether enough of the window would be on screen to grab it again: the
/// top strip where the title bar is must overlap a monitor by 100×30 px.
pub fn fits(bounds: &Bounds, monitors: &[Area]) -> bool {
    if bounds.width < 200 || bounds.height < 150 {
        return false;
    }
    monitors.iter().any(|m| {
        let left = bounds.x.max(m.x);
        let right = (bounds.x + bounds.width as i32).min(m.x + m.width as i32);
        let top = bounds.y.max(m.y);
        let bottom = (bounds.y + 40).min(m.y + m.height as i32);
        right - left >= 100 && bottom - top >= 30
    })
}

/// Puts the window where it was last time, if that's still on screen.
/// Call before the window is shown.
pub fn restore<R: Runtime>(window: &WebviewWindow<R>, path: &Path) {
    let Some(bounds) = load(path) else {
        return;
    };
    let monitors: Vec<Area> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| Area {
            x: m.position().x,
            y: m.position().y,
            width: m.size().width,
            height: m.size().height,
        })
        .collect();
    if !fits(&bounds, &monitors) {
        return;
    }
    // Position first: moving onto a monitor with another scale can resize it.
    let _ = window.set_position(PhysicalPosition::new(bounds.x, bounds.y));
    let _ = window.set_size(PhysicalSize::new(bounds.width, bounds.height));
    if bounds.maximized {
        let _ = window.maximize();
    }
}

/// Follows moves and resizes, and saves on close.
pub struct Tracker {
    path: PathBuf,
    normal: Mutex<Option<Bounds>>,
}

impl Tracker {
    pub fn new<R: Runtime>(path: PathBuf, window: &WebviewWindow<R>) -> Self {
        let tracker = Self {
            path,
            normal: Mutex::new(None),
        };
        tracker.remember(window);
        tracker
    }

    pub fn observe<R: Runtime>(&self, window: &WebviewWindow<R>, event: &WindowEvent) {
        match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => self.remember(window),
            WindowEvent::CloseRequested { .. } => self.save_now(window),
            _ => {}
        }
    }

    /// Writes the window's last normal place (on close, and when quitting from
    /// the tray, where no close happens).
    pub fn save_now<R: Runtime>(&self, window: &WebviewWindow<R>) {
        let normal = self.normal.lock().ok().and_then(|normal| *normal);
        if let Some(mut bounds) = normal {
            bounds.maximized = window.is_maximized().unwrap_or(false);
            if let Err(error) = save(&self.path, &bounds) {
                eprintln!("[window] couldn't save the window's place: {error}");
            }
        }
    }

    /// Keeps the latest normal (not maximized or minimized) size and place.
    fn remember<R: Runtime>(&self, window: &WebviewWindow<R>) {
        let maximized = window.is_maximized().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        if maximized || minimized {
            return;
        }
        if let (Ok(position), Ok(size), Ok(mut normal)) = (
            window.outer_position(),
            window.inner_size(),
            self.normal.lock(),
        ) {
            *normal = Some(Bounds {
                x: position.x,
                y: position.y,
                width: size.width,
                height: size.height,
                maximized: false,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRIMARY: Area = Area {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
    };

    fn bounds(x: i32, y: i32) -> Bounds {
        Bounds {
            x,
            y,
            width: 1280,
            height: 800,
            maximized: false,
        }
    }

    #[test]
    fn keeps_a_window_that_is_on_screen() {
        assert!(fits(&bounds(100, 100), &[PRIMARY]));
        // Mostly off the right edge, but its title strip can still be grabbed.
        assert!(fits(&bounds(1700, 500), &[PRIMARY]));
    }

    #[test]
    fn drops_a_window_left_on_an_unplugged_monitor() {
        assert!(!fits(&bounds(2500, 100), &[PRIMARY]));
        let second = Area {
            x: 1920,
            y: 0,
            width: 2560,
            height: 1440,
        };
        assert!(fits(&bounds(2500, 100), &[PRIMARY, second]));
        // Title bar above the top of every screen.
        assert!(!fits(&bounds(100, -500), &[PRIMARY]));
    }

    #[test]
    fn drops_nonsense_sizes() {
        let tiny = Bounds {
            width: 50,
            height: 40,
            ..bounds(100, 100)
        };
        assert!(!fits(&tiny, &[PRIMARY]));
    }

    #[test]
    fn saves_and_loads() {
        let path =
            std::env::temp_dir().join(format!("nocturne-window-{}.json", std::process::id()));
        let saved = Bounds {
            maximized: true,
            ..bounds(-8, 12)
        };
        save(&path, &saved).unwrap();
        assert_eq!(load(&path), Some(saved));
        std::fs::remove_file(&path).unwrap();
        assert_eq!(load(&path), None);
    }
}
