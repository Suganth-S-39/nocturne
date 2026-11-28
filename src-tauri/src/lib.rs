//! Nocturne core: the Tauri application library.
//!
//! - Opens the frameless main window. Its size, minimum size, frameless look
//!   and background colour come from `tauri.conf.json`; its title comes from
//!   `productName` in the same file, so the app's name is defined in one place.
//! - Starts the media thread (`media`), which follows Spotify and the
//!   YouTube Music app and streams track / playback / source events.
//! - Starts the lyrics service (`lyrics`), which the media thread tells about
//!   each new track; `.lrc` files dropped on the window go to it too.
//!
//! Modules (PROMPT.md §3): `media`, `lyrics`; `art` and `window` arrive in
//! later phases.

pub mod lyrics;
pub mod media;

use tauri::{App, DragDropEvent, Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use lyrics::service::LyricsHandle;

/// Label of the main window. Must match `tauri.conf.json` and
/// `capabilities/default.json`.
const MAIN_WINDOW_LABEL: &str = "main";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let lyrics = LyricsHandle::start(app.handle().clone())?;
            let on_track = {
                let lyrics = lyrics.clone();
                move |track| lyrics.on_track(track)
            };
            app.manage(media::service::start(app.handle().clone(), on_track));

            let window = create_main_window(app)?;
            let drop_target = lyrics.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                    drop_target.import_files(paths);
                }
            });
            app.manage(lyrics);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            media::commands::media_get_state,
            media::commands::media_pin_source,
            media::commands::media_resync,
            lyrics::commands::lyrics_get_current,
            lyrics::commands::lyrics_set_offset,
            lyrics::commands::lyrics_refetch,
            dev_log,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the Tauri application");
}

/// Dev builds of the frontend send frame-timing stats here, so they show in
/// the terminal running `tauri dev` (src/dev/perfLog.ts). Release builds
/// never call it.
#[tauri::command]
fn dev_log(message: String) {
    println!("[webview] {message}");
}

/// Builds the main window from its config entry and titles it with the
/// product name. The entry is marked `"create": false`, so Tauri leaves the
/// window creation to us.
fn create_main_window(app: &App) -> Result<WebviewWindow, Box<dyn std::error::Error>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW_LABEL)
        .ok_or("tauri.conf.json has no window labelled \"main\"")?
        .clone();
    let title = app.package_info().name.clone();

    let window = WebviewWindowBuilder::from_config(app.handle(), &config)?
        .title(title)
        .build()?;
    Ok(window)
}
