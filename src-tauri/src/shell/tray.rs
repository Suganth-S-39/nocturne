//! The tray icon (PROMPT.md §11.5): left-click shows or hides the lyrics;
//! right-click opens Show/Hide, Style ▸, Show lyrics in ▸, Lock, Resync,
//! Settings, Start with Windows ✓ and Quit. Ticks follow your settings (the
//! frontend mirrors them through `shell_sync`); choices that change settings
//! go back to the frontend as actions.

use std::sync::Mutex;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

use super::{MAIN, Mode, Shell, StyleItem, send_action};

pub struct Tray {
    show: MenuItem<tauri::Wry>,
    style_menu: Submenu<tauri::Wry>,
    styles: Mutex<Vec<(StyleItem, CheckMenuItem<tauri::Wry>)>>,
    modes: Vec<(Mode, CheckMenuItem<tauri::Wry>)>,
    lock: CheckMenuItem<tauri::Wry>,
    autostart: CheckMenuItem<tauri::Wry>,
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Hide Nocturne", true, None::<&str>)?;
    let style_menu = Submenu::with_id(app, "styles", "Style", true)?;
    let modes = [
        (Mode::Window, "Window"),
        (Mode::Fullscreen, "Full screen"),
        (Mode::Overlay, "Floating"),
    ]
    .into_iter()
    .map(|(mode, label)| {
        let id = format!("mode:{}", mode.id());
        CheckMenuItem::with_id(app, id, label, true, false, None::<&str>).map(|item| (mode, item))
    })
    .collect::<tauri::Result<Vec<_>>>()?;
    let mode_menu = Submenu::with_id(app, "modes", "Show lyrics in", true)?;
    for (_, item) in &modes {
        mode_menu.append(item)?;
    }
    let lock = CheckMenuItem::with_id(app, "lock", "Lock", true, false, None::<&str>)?;
    let resync = MenuItem::with_id(app, "resync", "Resync", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
    let enabled = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart = CheckMenuItem::with_id(
        app,
        "autostart",
        "Start with Windows",
        true,
        enabled,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit Nocturne", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &show,
            &PredefinedMenuItem::separator(app)?,
            &style_menu,
            &mode_menu,
            &lock,
            &resync,
            &settings,
            &PredefinedMenuItem::separator(app)?,
            &autostart,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("Nocturne")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                super::toggle_visible(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    app.manage(Tray {
        show,
        style_menu,
        styles: Mutex::new(Vec::new()),
        modes,
        lock,
        autostart,
    });
    Ok(())
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "show" => super::toggle_visible(app),
        "quit" => super::quit(app),
        "autostart" => {
            let on = app.autolaunch().is_enabled().unwrap_or(false);
            if let Err(error) = super::set_autostart(app, !on) {
                eprintln!("[tray] {error}");
            }
            send_action(app, "autostart", None);
        }
        "lock" => send_action(app, "lock", None),
        "resync" => send_action(app, "resync", None),
        "settings" => {
            // Settings live in the main window's Screen panel.
            if let Some(main) = app.get_webview_window(MAIN) {
                let _ = main.show();
                let _ = main.unminimize();
                let _ = main.set_focus();
            }
            send_action(app, "settings", None);
        }
        other => {
            if let Some(style) = other.strip_prefix("style:") {
                send_action(app, "style", Some(style.to_owned()));
            } else if let Some(mode) = other.strip_prefix("mode:") {
                send_action(app, "mode", Some(mode.to_owned()));
            }
        }
    }
    // A check item ticks itself when clicked; put the ticks back to the truth
    // until the frontend's answer arrives.
    refresh(app);
}

/// (Re)fills the Style menu when the list of styles changes.
pub fn set_styles(app: &AppHandle) {
    let Some(tray) = app.try_state::<Tray>() else {
        return;
    };
    let wanted = app.state::<Shell>().state().styles.clone();
    let mut styles = tray.styles.lock().unwrap_or_else(|p| p.into_inner());
    let current: Vec<StyleItem> = styles.iter().map(|(style, _)| style.clone()).collect();
    if current == wanted {
        return;
    }
    for (_, item) in styles.drain(..) {
        let _ = tray.style_menu.remove(&item);
    }
    for style in wanted {
        let id = format!("style:{}", style.id);
        if let Ok(item) = CheckMenuItem::with_id(app, id, &style.name, true, false, None::<&str>) {
            let _ = tray.style_menu.append(&item);
            styles.push((style, item));
        }
    }
}

/// Puts the menu's ticks and the Show/Hide label in line with the state.
pub fn refresh(app: &AppHandle) {
    let Some(tray) = app.try_state::<Tray>() else {
        return;
    };
    let state = app.state::<Shell>().state().clone();
    let label = if super::is_showing(app) {
        "Hide Nocturne"
    } else {
        "Show Nocturne"
    };
    let _ = tray.show.set_text(label);
    for (mode, item) in &tray.modes {
        let _ = item.set_checked(*mode == state.mode);
    }
    for (style, item) in tray.styles.lock().unwrap_or_else(|p| p.into_inner()).iter() {
        let _ = item.set_checked(style.id == state.style);
    }
    let _ = tray.lock.set_checked(state.locked);
    let _ = tray
        .autostart
        .set_checked(app.autolaunch().is_enabled().unwrap_or(false));
}
