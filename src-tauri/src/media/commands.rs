//! Tauri commands the frontend calls for media.

use tauri::State;

use super::events::MediaState;
use super::service::{MediaHandle, Msg};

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
