//! Tauri commands the frontend calls for media.

use tauri::State;
use tauri::ipc::Response;
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};

use super::events::MediaState;
use super::icon::icon_png;
use super::service::{MediaHandle, Msg};

/// Icon size for the source pill (shown at up to ~28 px, so crisp at 2× scale).
const ICON_PX: i32 = 64;

/// Current track, playback and sources, so a freshly loaded window can catch
/// up on events it missed.
#[tauri::command]
pub fn media_get_state(media: State<'_, MediaHandle>) -> MediaState {
    media.state()
}

/// Keeps a source active even while another one plays; `null` unpins.
#[tauri::command]
pub fn media_pin_source(media: State<'_, MediaHandle>, source_app_id: Option<String>) {
    media.send(Msg::Pin(source_app_id));
}

/// Re-reads and re-sends everything (from Phase 2 it also re-fetches lyrics).
#[tauri::command]
pub fn media_resync(media: State<'_, MediaHandle>) {
    media.send(Msg::Resync);
}

/// A detected source app's own icon, as PNG bytes.
#[tauri::command]
pub async fn media_app_icon(
    media: State<'_, MediaHandle>,
    source_app_id: String,
) -> Result<Response, String> {
    known_source(&media, &source_app_id)?;
    let png = tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: balanced COM init/uninit on this blocking-pool thread.
        unsafe {
            let initialised = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let png = icon_png(&source_app_id, ICON_PX);
            if initialised {
                CoUninitialize();
            }
            png
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    png.map(Response::new)
        .ok_or_else(|| "Windows has no icon for this app".to_owned())
}

/// Opens (or brings forward) a detected source app.
#[tauri::command]
pub fn media_open_app(media: State<'_, MediaHandle>, source_app_id: String) -> Result<(), String> {
    known_source(&media, &source_app_id)?;
    std::process::Command::new("explorer.exe")
        .arg(format!("shell:AppsFolder\\{source_app_id}"))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Only apps the media thread actually found may be looked up or launched.
fn known_source(media: &MediaHandle, source_app_id: &str) -> Result<(), String> {
    let known = media
        .state()
        .sources
        .iter()
        .any(|source| source.source_app_id == source_app_id);
    if known {
        Ok(())
    } else {
        Err(format!("unknown source {source_app_id}"))
    }
}
