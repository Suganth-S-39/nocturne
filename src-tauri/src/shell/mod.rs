//! Nocturne's place in Windows (PROMPT.md §11.5, §12; Phase 6): which window
//! shows the lyrics, the tray icon and its menu, global hotkeys, starting
//! with Windows and one copy at a time.
//!
//! The frontend owns your settings. The main window mirrors the few this side
//! needs (`shell_sync`: the mode, Lock, the style, the close button) and gets
//! tray and hotkey actions back as `shell://action` events, so a choice made
//! from the tray goes through the same settings as one made in the app.
//! Showing and hiding windows, quitting and "Start with Windows" are done
//! here, so they work even while the main window is hidden.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

pub mod hotkeys;
pub mod occlusion;
pub mod overlay;
pub mod tray;

/// Window labels. Must match `tauri.conf.json` and `capabilities/`.
pub const MAIN: &str = "main";
pub const OVERLAY: &str = "overlay";
/// Windows starts Nocturne with this at sign-in (see `autostart_set`).
pub const AUTOSTART_ARG: &str = "--autostart";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    #[default]
    Window,
    Fullscreen,
    Overlay,
}

impl Mode {
    pub fn id(self) -> &'static str {
        match self {
            Mode::Window => "window",
            Mode::Fullscreen => "fullscreen",
            Mode::Overlay => "overlay",
        }
    }

    pub fn from_id(id: &str) -> Option<Mode> {
        [Mode::Window, Mode::Fullscreen, Mode::Overlay]
            .into_iter()
            .find(|m| m.id() == id)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleItem {
    pub id: String,
    pub name: String,
}

/// What the main window mirrors from your settings.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellState {
    pub mode: Mode,
    /// Window mode: no moving or resizing. Floating: clicks pass through.
    pub locked: bool,
    pub style: String,
    /// Every style, in order, for the tray's Style menu.
    pub styles: Vec<StyleItem>,
    /// The close button hides Nocturne to the tray instead of quitting.
    pub close_to_tray: bool,
}

impl Default for ShellState {
    fn default() -> Self {
        Self {
            mode: Mode::Window,
            locked: false,
            style: String::new(),
            styles: Vec::new(),
            close_to_tray: true,
        }
    }
}

pub struct Shell {
    state: Mutex<ShellState>,
    /// You hid the lyrics (tray or hotkey); cleared when the mode changes.
    hidden: AtomicBool,
    /// Quitting for real: the main window may close.
    quitting: AtomicBool,
}

impl Shell {
    pub fn new(initial: ShellState) -> Self {
        Self {
            state: Mutex::new(initial),
            hidden: AtomicBool::new(false),
            quitting: AtomicBool::new(false),
        }
    }

    pub fn state(&self) -> MutexGuard<'_, ShellState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn is_quitting(&self) -> bool {
        self.quitting.load(Ordering::SeqCst)
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
}

/// Asks the main window's frontend to do something with your settings
/// (change the style, the mode, Lock, nudge the sync…).
pub fn send_action(app: &AppHandle, action: &str, value: Option<String>) {
    let payload = Action {
        action: action.to_owned(),
        value,
    };
    if let Err(error) = app.emit_to(MAIN, "shell://action", payload) {
        eprintln!("[shell] couldn't send {action}: {error}");
    }
}

/// The mode and close-button choice saved in `settings.json`, read before the
/// frontend starts, so the right window shows first (no flash of the other).
pub fn saved_state(settings_file: &Path) -> ShellState {
    let saved = std::fs::read_to_string(settings_file)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
    let settings = saved.as_ref().and_then(|value| value.get("settings"));
    let field = |name: &str| settings.and_then(|s| s.get(name));
    ShellState {
        mode: field("mode")
            .and_then(|v| v.as_str())
            .and_then(Mode::from_id)
            .unwrap_or_default(),
        locked: field("locked").and_then(|v| v.as_bool()).unwrap_or(false),
        close_to_tray: field("closeToTray")
            .and_then(|v| v.as_bool())
            .unwrap_or(true),
        ..ShellState::default()
    }
}

/// The window showing the lyrics in the current mode.
pub fn surface(app: &AppHandle) -> Option<WebviewWindow> {
    let mode = app.state::<Shell>().state().mode;
    match mode {
        Mode::Overlay => app.get_webview_window(OVERLAY),
        _ => app.get_webview_window(MAIN),
    }
}

/// Shows the window for the current mode and hides the other. `changed`: the
/// mode just changed (or this is startup), so the window shown is brought
/// forward; otherwise visibility is left as it is and only Lock is applied.
pub fn apply_mode(app: &AppHandle, changed: bool) {
    let shell = app.state::<Shell>();
    let (mode, locked) = {
        let state = shell.state();
        (state.mode, state.locked)
    };
    let hidden = shell.hidden.load(Ordering::SeqCst);
    if mode == Mode::Overlay {
        if let Some(window) = overlay::ensure(app) {
            overlay::set_locked(&window, locked);
            if changed && !hidden {
                let _ = window.show();
            }
        }
        if changed && let Some(main) = app.get_webview_window(MAIN) {
            let _ = main.hide();
        }
    } else if changed {
        if let Some(window) = app.get_webview_window(OVERLAY) {
            overlay::remember(app, &window);
            let _ = window.hide();
        }
        if let Some(main) = app.get_webview_window(MAIN)
            && !hidden
        {
            let _ = main.show();
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
    }
    tray::refresh(app);
}

/// Shows the lyrics again (a second launch, the tray's Show).
pub fn show(app: &AppHandle) {
    app.state::<Shell>().hidden.store(false, Ordering::SeqCst);
    if let Some(window) = surface(app) {
        let _ = window.show();
        let _ = window.unminimize();
        if window.label() == MAIN {
            let _ = window.set_focus();
        }
    }
    tray::refresh(app);
}

/// Hides or shows the lyrics (Ctrl+Alt+L, the tray icon, Show/Hide).
pub fn toggle_visible(app: &AppHandle) {
    let visible = surface(app)
        .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
    if visible {
        app.state::<Shell>().hidden.store(true, Ordering::SeqCst);
        if let Some(window) = surface(app) {
            if window.label() == OVERLAY {
                overlay::remember(app, &window);
            }
            let _ = window.hide();
        }
        tray::refresh(app);
    } else {
        show(app);
    }
}

/// Whether the lyrics window is showing (for the tray's Show/Hide label).
pub fn is_showing(app: &AppHandle) -> bool {
    surface(app).is_some_and(|w| w.is_visible().unwrap_or(false))
}

/// The close button: hide to the tray, or quit if you've turned that off.
/// Returns whether the window should stay open (hidden).
pub fn on_close_requested(app: &AppHandle) -> bool {
    let shell = app.state::<Shell>();
    if shell.is_quitting() {
        return false;
    }
    if !shell.state().close_to_tray {
        quit(app);
        return false;
    }
    shell.hidden.store(true, Ordering::SeqCst);
    if let Some(main) = app.get_webview_window(MAIN) {
        let _ = main.hide();
    }
    send_action(app, "hiddenToTray", None);
    tray::refresh(app);
    true
}

/// Quits (once): remembers where both windows were, then exits.
pub fn quit(app: &AppHandle) {
    if app.state::<Shell>().quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(window) = app.get_webview_window(OVERLAY) {
        overlay::remember(app, &window);
        overlay::save(app);
    }
    if let (Some(main), Some(tracker)) = (
        app.get_webview_window(MAIN),
        app.try_state::<crate::window_state::Tracker>(),
    ) {
        tracker.save_now(&main);
    }
    app.exit(0);
}

/// The frontend's mirror of your settings: shows the right window and keeps
/// the tray menu's ticks right. Async on purpose: it may create the floating
/// window, which deadlocks in a synchronous command on Windows (Tauri's
/// WebviewWindowBuilder docs).
#[tauri::command]
pub async fn shell_sync(app: AppHandle, state: ShellState) {
    let shell = app.state::<Shell>();
    let changed = {
        let mut current = shell.state();
        let changed = current.mode != state.mode;
        *current = state;
        changed
    };
    if changed {
        shell.hidden.store(false, Ordering::SeqCst);
    }
    tray::set_styles(&app);
    apply_mode(&app, changed);
}

/// "Start with Windows": the current state, from Windows itself.
#[tauri::command]
pub fn autostart_get(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn autostart_set(app: AppHandle, enabled: bool) -> Result<bool, String> {
    set_autostart(&app, enabled)
}

pub fn set_autostart(app: &AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    let result = if enabled {
        manager.enable()
    } else {
        manager.disable()
    };
    result.map_err(|error| format!("Windows didn't accept the change ({error})."))?;
    tray::refresh(app);
    Ok(manager.is_enabled().unwrap_or(enabled))
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
    pub current: bool,
}

/// The connected monitors, for choosing where full screen goes.
#[tauri::command]
pub fn monitors_list(app: AppHandle) -> Vec<MonitorInfo> {
    let Some(window) = app.get_webview_window(MAIN) else {
        return Vec::new();
    };
    let name_of = |m: &tauri::Monitor| m.name().cloned().unwrap_or_default();
    let primary = window.primary_monitor().ok().flatten().map(|m| name_of(&m));
    let current = window.current_monitor().ok().flatten().map(|m| name_of(&m));
    window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| MonitorInfo {
            name: name_of(m),
            width: m.size().width,
            height: m.size().height,
            primary: primary.as_deref() == Some(name_of(m).as_str()),
            current: current.as_deref() == Some(name_of(m).as_str()),
        })
        .collect()
}

/// Full screen on and off, on the monitor you chose (or the current one).
#[tauri::command]
pub fn window_fullscreen(app: AppHandle, on: bool, monitor: Option<String>) -> Result<(), String> {
    let window = app
        .get_webview_window(MAIN)
        .ok_or("The main window isn't open.")?;
    let fail = |error: tauri::Error| error.to_string();
    if !on {
        return window.set_fullscreen(false).map_err(fail);
    }
    if let Some(name) = monitor {
        let current = window.current_monitor().ok().flatten();
        let target = window
            .available_monitors()
            .unwrap_or_default()
            .into_iter()
            .find(|m| m.name() == Some(&name));
        if let Some(target) = target
            && current.and_then(|m| m.name().cloned()).as_deref() != Some(name.as_str())
        {
            // Out of full screen, onto the chosen monitor, then full screen.
            let _ = window.set_fullscreen(false);
            let _ = window.unmaximize();
            let at = target.position();
            let _ = window.set_position(PhysicalPosition::new(at.x + 40, at.y + 40));
        }
    }
    window.set_fullscreen(true).map_err(fail)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(json: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!(
            "nocturne-shell-{}-{}.json",
            std::process::id(),
            json.len()
        ));
        std::fs::write(&path, json).unwrap();
        path
    }

    #[test]
    fn reads_the_saved_mode_before_the_frontend_starts() {
        let path = write(r#"{"settings":{"mode":"overlay","locked":true,"closeToTray":false}}"#);
        let state = saved_state(&path);
        assert_eq!(state.mode, Mode::Overlay);
        assert!(state.locked);
        assert!(!state.close_to_tray);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn falls_back_to_the_defaults() {
        let missing = std::env::temp_dir().join("nocturne-no-such-settings.json");
        assert_eq!(saved_state(&missing), ShellState::default());
        let path = write(r#"{"settings":{"mode":"sideways"}}"#);
        assert_eq!(saved_state(&path).mode, Mode::Window);
        assert!(saved_state(&path).close_to_tray);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn modes_round_trip_through_their_ids() {
        for mode in [Mode::Window, Mode::Fullscreen, Mode::Overlay] {
            assert_eq!(Mode::from_id(mode.id()), Some(mode));
        }
        assert_eq!(Mode::from_id("nope"), None);
    }
}
