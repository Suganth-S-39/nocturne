//! Tauri commands the frontend calls for lyrics.

use tauri::State;

use super::payload::LyricsPayload;
use super::service::LyricsHandle;

/// The current track's lyrics state, so a freshly loaded window can catch up.
#[tauri::command]
pub fn lyrics_get_current(lyrics: State<'_, LyricsHandle>) -> Option<LyricsPayload> {
    lyrics.current()
}

/// Saves the sync offset for a song (+ = lyrics earlier), in ms.
#[tauri::command]
pub fn lyrics_set_offset(lyrics: State<'_, LyricsHandle>, lyrics_key: String, offset_ms: i64) {
    lyrics.set_offset(&lyrics_key, offset_ms);
}

/// Looks the current song up again, skipping the cache (the Resync button).
#[tauri::command]
pub fn lyrics_refetch(lyrics: State<'_, LyricsHandle>) {
    lyrics.refetch();
}
