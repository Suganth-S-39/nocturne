//! Nocturne core: the Tauri application library.
//!
//! - Opens the frameless main window. Its size limits, frameless look and
//!   background colour come from `tauri.conf.json`; its title comes from
//!   `productName` in the same file, so the app's name is defined in one place.
//!   Its last size and position are restored (`window_state`).
//! - Starts the media thread (`media`), which follows Spotify and the
//!   YouTube Music app and streams track / playback / source events. For
//!   each new song, `art` reads the album cover and picks colours from it.
//! - Starts the lyrics service (`lyrics`), which the media thread tells about
//!   each new track; `.lrc` files dropped on the window go to it too.
//! - Settings are saved by `tauri-plugin-store` (the frontend owns them), and
//!   `power` keeps the display on while music plays if asked to.
//! - `audio` listens to what's playing, when the frontend asks, so auto-sync
//!   can line the lyrics up with the singing (nothing is recorded or sent).
//! - `shell` is Nocturne's place in Windows: the floating window, the tray
//!   icon, global hotkeys, starting with Windows, one copy at a time, and
//!   pausing while the main window is covered (Phase 6).
//!
//! - `backgrounds` keeps your own images and videos for the background and
//!   serves them to the windows (`http://background.localhost/`).
//!
//! Modules (PROMPT.md §3): `media`, `art`, `lyrics`, `audio`, `shell`.

pub mod art;
pub mod audio;
pub mod backgrounds;
pub mod lyrics;
pub mod media;
pub mod power;
pub mod shell;
pub mod window_state;

use tauri::{App, DragDropEvent, Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

use lyrics::service::LyricsHandle;

/// Label of the main window. Must match `tauri.conf.json` and
/// `capabilities/default.json`.
const MAIN_WINDOW_LABEL: &str = shell::MAIN;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First, so a second launch only brings this copy forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            shell::show(app)
        }))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![shell::AUTOSTART_ARG]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(shell::hotkeys::on_shortcut)
                .build(),
        )
        // Your own backgrounds, served off the window's thread (videos in pieces).
        .register_asynchronous_uri_scheme_protocol(backgrounds::SCHEME, |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let library = app.state::<backgrounds::Library>();
                responder.respond(backgrounds::respond(&library, &request));
            });
        })
        .setup(|app| {
            let lyrics = LyricsHandle::start(app.handle().clone())?;
            let on_track = {
                let lyrics = lyrics.clone();
                move |track| lyrics.on_track(track)
            };
            let media = media::service::start(app.handle().clone(), on_track);
            app.manage(audio::AudioHandle::start(
                app.handle().clone(),
                media.shared(),
            ));
            app.manage(media);
            app.manage(power::KeepAwake::start());

            // The saved mode decides which window shows first.
            let data = app.path().data_dir()?.join(&app.package_info().name);
            app.manage(backgrounds::Library::new(data.join("backgrounds")));
            let saved = shell::saved_state(&data.join("settings.json"));
            let floating = saved.mode == shell::Mode::Overlay;
            app.manage(shell::Shell::new(saved));
            app.manage(shell::hotkeys::Bindings::default());
            shell::overlay::init(app.handle(), data.join("overlay.json"));

            let window = create_main_window(app)?;
            let place = data.join("window.json");
            window_state::restore(&window, &place);
            app.manage(window_state::Tracker::new(place, &window));
            let handle = app.handle().clone();
            let drop_target = lyrics.clone();
            let observed = window.clone();
            window.on_window_event(move |event| {
                handle
                    .state::<window_state::Tracker>()
                    .observe(&observed, event);
                match event {
                    // Images and videos become backgrounds; the rest goes to lyrics (.lrc).
                    WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                        let (media, rest): (Vec<_>, Vec<_>) = paths
                            .iter()
                            .cloned()
                            .partition(|path| backgrounds::kind_of(path).is_some());
                        if !media.is_empty() {
                            backgrounds::add_dropped(&handle, media);
                        }
                        if !rest.is_empty() {
                            drop_target.import_files(&rest);
                        }
                    }
                    // The close button hides to the tray, unless you've said otherwise.
                    WindowEvent::CloseRequested { api, .. }
                        if shell::on_close_requested(&handle) =>
                    {
                        api.prevent_close();
                    }
                    _ => {}
                }
            });
            shell::tray::create(app.handle())?;
            shell::occlusion::start(app.handle());
            // Started by Windows at sign-in: stay in the tray (unless floating).
            let at_sign_in = std::env::args().any(|arg| arg == shell::AUTOSTART_ARG);
            if floating {
                shell::apply_mode(app.handle(), true);
            } else if !at_sign_in {
                window.show()?;
            }
            app.manage(lyrics);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            media::commands::media_get_state,
            media::commands::media_pin_source,
            media::commands::media_resync,
            media::commands::media_app_icon,
            media::commands::media_open_app,
            lyrics::commands::lyrics_get_current,
            lyrics::commands::lyrics_set_offset,
            lyrics::commands::lyrics_refetch,
            power::power_set_keep_awake,
            audio::audio_listen,
            audio::audio_stop,
            shell::shell_sync,
            shell::autostart_get,
            shell::autostart_set,
            shell::monitors_list,
            shell::window_fullscreen,
            shell::hotkeys::hotkeys_set,
            shell::overlay::overlay_strip,
            backgrounds::backgrounds_list,
            backgrounds::backgrounds_add,
            backgrounds::backgrounds_remove,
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

/// Builds the main window from its config entry, hidden (it's shown once it's
/// in its remembered place), and titles it with the product name. The entry
/// is marked `"create": false`, so Tauri leaves the window creation to us.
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
        .visible(false)
        .build()?;
    Ok(window)
}
