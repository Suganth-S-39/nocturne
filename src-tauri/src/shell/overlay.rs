//! The floating window (PROMPT.md §12.3): a separate see-through, borderless,
//! always-on-top window, out of the taskbar, that floats the lyrics over
//! whatever you're doing. Lock makes it click-through. It remembers its place
//! on each monitor (`%APPDATA%\Nocturne\overlay.json`), comes back on screen
//! if its monitor goes away, and the strip preset lays it along the bottom of
//! the screen. The page inside is the same app, told apart by the window's
//! label (src/overlay/).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::window::Color;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use super::{OVERLAY, send_action};
use crate::window_state::{Area, Bounds, fits};

/// How often a visible floating window is checked for being off screen.
const WATCH_EVERY: Duration = Duration::from_secs(2);
/// Saving the place while you drag: at most this often.
const SAVE_EVERY: Duration = Duration::from_secs(2);

/// Where the floating window was on each monitor, and which was used last.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Memory {
    pub last: Option<String>,
    pub places: HashMap<String, Bounds>,
}

/// A monitor: its name (how it's remembered) and usable area.
#[derive(Clone, Debug)]
pub struct Screen {
    pub key: String,
    pub area: Area,
    pub work: Area,
    pub primary: bool,
}

pub struct Overlay {
    path: PathBuf,
    memory: Mutex<Memory>,
    saved_at: Mutex<Option<Instant>>,
}

pub fn init(app: &AppHandle, path: PathBuf) {
    let memory = std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    app.manage(Overlay {
        path,
        memory: Mutex::new(memory),
        saved_at: Mutex::new(None),
    });
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(WATCH_EVERY).await;
            keep_on_screen(&handle);
        }
    });
}

/// The floating window, created (hidden, in its remembered place) if needed.
pub fn ensure(app: &AppHandle) -> Option<WebviewWindow> {
    if let Some(window) = app.get_webview_window(OVERLAY) {
        return Some(window);
    }
    let built = WebviewWindowBuilder::new(app, OVERLAY, WebviewUrl::App("index.html".into()))
        .title("Nocturne · Floating")
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .maximizable(false)
        .minimizable(false)
        .focused(false)
        .visible(false)
        .min_inner_size(260.0, 96.0)
        .inner_size(900.0, 240.0)
        .build();
    let window = match built {
        Ok(window) => window,
        Err(error) => {
            eprintln!("[overlay] couldn't open the floating window: {error}");
            return None;
        }
    };
    let screens = screens(&window);
    let memory = app.state::<Overlay>().memory().clone();
    move_to(&window, place_for(&memory, &screens));
    let handle = app.clone();
    let observed = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            remember(&handle, &observed);
            save_soon(&handle);
        }
        WindowEvent::CloseRequested { api, .. } => {
            // Alt+F4 on the floating window: back to the main window.
            if !handle.state::<super::Shell>().is_quitting() {
                api.prevent_close();
                send_action(&handle, "mode", Some("window".into()));
            }
        }
        _ => {}
    });
    Some(window)
}

/// Lock: clicks pass through to whatever is underneath.
pub fn set_locked(window: &WebviewWindow, locked: bool) {
    let _ = window.set_ignore_cursor_events(locked);
}

/// Notes where the floating window is now, against its monitor.
pub fn remember(app: &AppHandle, window: &WebviewWindow) {
    let Some(bounds) = bounds_of(window) else {
        return;
    };
    let Some(key) = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| monitor_key(&m))
    else {
        return;
    };
    let overlay = app.state::<Overlay>();
    let mut memory = overlay.memory();
    memory.places.insert(key.clone(), bounds);
    memory.last = Some(key);
}

/// Writes the remembered places to disk.
pub fn save(app: &AppHandle) {
    let overlay = app.state::<Overlay>();
    let memory = overlay.memory().clone();
    if let Err(error) = write(&overlay.path, &memory) {
        eprintln!("[overlay] couldn't save the floating window's place: {error}");
    }
    if let Ok(mut at) = overlay.saved_at.lock() {
        *at = Some(Instant::now());
    }
}

fn save_soon(app: &AppHandle) {
    let overlay = app.state::<Overlay>();
    let due = overlay
        .saved_at
        .lock()
        .map(|at| at.is_none_or(|at| at.elapsed() >= SAVE_EVERY))
        .unwrap_or(true);
    if due {
        save(app);
    }
}

/// The strip preset: wide and low, along the bottom of the current screen.
#[tauri::command]
pub fn overlay_strip(app: AppHandle) {
    let Some(window) = app.get_webview_window(OVERLAY) else {
        return;
    };
    let screens = screens(&window);
    let current = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| monitor_key(&m));
    let screen = screens
        .iter()
        .find(|s| Some(&s.key) == current.as_ref())
        .or_else(|| screens.iter().find(|s| s.primary))
        .or(screens.first());
    if let Some(screen) = screen {
        move_to(&window, strip(&screen.work));
        remember(&app, &window);
        save(&app);
    }
}

impl Overlay {
    fn memory(&self) -> std::sync::MutexGuard<'_, Memory> {
        self.memory.lock().unwrap_or_else(|p| p.into_inner())
    }
}

/// Brings a visible floating window back if its monitor went away.
fn keep_on_screen(app: &AppHandle) {
    let Some(window) = app.get_webview_window(OVERLAY) else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    let Some(bounds) = bounds_of(&window) else {
        return;
    };
    let screens = screens(&window);
    let areas: Vec<Area> = screens.iter().map(|s| s.area).collect();
    if areas.is_empty() || fits(&bounds, &areas) {
        return;
    }
    let memory = app.state::<Overlay>().memory().clone();
    move_to(&window, place_for(&memory, &screens));
}

fn bounds_of(window: &WebviewWindow) -> Option<Bounds> {
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    Some(Bounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: false,
    })
}

fn move_to(window: &WebviewWindow, bounds: Bounds) {
    // Position first: landing on a monitor with another scale can resize it.
    let _ = window.set_position(PhysicalPosition::new(bounds.x, bounds.y));
    let _ = window.set_size(PhysicalSize::new(bounds.width, bounds.height));
}

fn monitor_key(monitor: &tauri::Monitor) -> String {
    match monitor.name() {
        Some(name) if !name.is_empty() => name.clone(),
        _ => {
            let (p, s) = (monitor.position(), monitor.size());
            format!("{}x{}@{},{}", s.width, s.height, p.x, p.y)
        }
    }
}

fn screens(window: &WebviewWindow) -> Vec<Screen> {
    let primary = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| monitor_key(&m));
    window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let work = m.work_area();
            let key = monitor_key(m);
            Screen {
                primary: primary.as_deref() == Some(key.as_str()),
                key,
                area: Area {
                    x: m.position().x,
                    y: m.position().y,
                    width: m.size().width,
                    height: m.size().height,
                },
                work: Area {
                    x: work.position.x,
                    y: work.position.y,
                    width: work.size.width,
                    height: work.size.height,
                },
            }
        })
        .collect()
}

fn write(path: &Path, memory: &Memory) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let json = serde_json::to_string_pretty(memory).map_err(std::io::Error::other)?;
    std::fs::write(path, json)
}

/// Where the floating window goes: where it last was, if that monitor is
/// still here and the place is on screen; else its place on the main monitor;
/// else the strip on the main monitor.
pub fn place_for(memory: &Memory, screens: &[Screen]) -> Bounds {
    let areas: Vec<Area> = screens.iter().map(|s| s.area).collect();
    let usable = |key: &str| {
        memory
            .places
            .get(key)
            .filter(|b| screens.iter().any(|s| s.key == key) && fits(b, &areas))
            .copied()
    };
    let primary = screens.iter().find(|s| s.primary).or(screens.first());
    memory
        .last
        .as_deref()
        .and_then(usable)
        .or_else(|| primary.and_then(|s| usable(&s.key)))
        .unwrap_or_else(|| match primary {
            Some(screen) => strip(&screen.work),
            None => Bounds {
                x: 100,
                y: 100,
                width: 900,
                height: 240,
                maximized: false,
            },
        })
}

/// The strip: 72 % of the usable width (at most 1600 px), 20 % of its height
/// (160–360 px), centred just above the bottom edge (the taskbar's not in it).
pub fn strip(work: &Area) -> Bounds {
    let width = ((work.width as f64 * 0.72).round() as u32).clamp(260, 1600);
    let height = ((work.height as f64 * 0.2).round() as u32).clamp(160, 360);
    let margin = (work.height as f64 * 0.04).round() as i32;
    Bounds {
        x: work.x + (work.width as i32 - width as i32) / 2,
        y: work.y + work.height as i32 - height as i32 - margin,
        width,
        height,
        maximized: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(key: &str, x: i32, primary: bool) -> Screen {
        let area = Area {
            x,
            y: 0,
            width: 1920,
            height: 1080,
        };
        Screen {
            key: key.into(),
            area,
            // A taskbar 48 px tall along the bottom.
            work: Area {
                height: 1032,
                ..area
            },
            primary,
        }
    }

    fn place(x: i32, y: i32) -> Bounds {
        Bounds {
            x,
            y,
            width: 900,
            height: 240,
            maximized: false,
        }
    }

    #[test]
    fn the_strip_sits_above_the_taskbar_centred() {
        let work = screen("one", 0, true).work;
        let b = strip(&work);
        assert_eq!((b.width, b.height), (1382, 206));
        assert_eq!(b.x, (1920 - 1382) / 2);
        assert!(b.y + b.height as i32 <= work.y + work.height as i32);
    }

    #[test]
    fn goes_back_where_it_was_on_that_monitor() {
        let screens = [screen("one", 0, true), screen("two", 1920, false)];
        let mut memory = Memory::default();
        memory.places.insert("one".into(), place(50, 60));
        memory.places.insert("two".into(), place(2100, 700));
        memory.last = Some("two".into());
        assert_eq!(place_for(&memory, &screens), place(2100, 700));
    }

    #[test]
    fn a_missing_monitor_falls_back_to_the_main_one() {
        let screens = [screen("one", 0, true)];
        let mut memory = Memory::default();
        memory.places.insert("two".into(), place(2100, 700));
        memory.last = Some("two".into());
        // Nothing remembered for the main monitor: the strip there.
        assert_eq!(place_for(&memory, &screens), strip(&screens[0].work));
        memory.places.insert("one".into(), place(50, 60));
        assert_eq!(place_for(&memory, &screens), place(50, 60));
    }

    #[test]
    fn an_off_screen_place_is_not_reused() {
        let screens = [screen("one", 0, true)];
        let mut memory = Memory::default();
        memory.places.insert("one".into(), place(5000, 60));
        memory.last = Some("one".into());
        assert_eq!(place_for(&memory, &screens), strip(&screens[0].work));
    }

    #[test]
    fn memory_survives_a_round_trip() {
        let path =
            std::env::temp_dir().join(format!("nocturne-overlay-{}.json", std::process::id()));
        let mut memory = Memory::default();
        memory.places.insert("one".into(), place(50, 60));
        memory.last = Some("one".into());
        write(&path, &memory).unwrap();
        let read: Memory = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(read, memory);
        std::fs::remove_file(&path).unwrap();
    }
}
