//! Now-playing detection (PROMPT.md §4) for the two supported players:
//! Spotify and the installed YouTube Music app (DECISIONS.md D-016).
//!
//! - `gsmtc`: talks to Windows' Global System Media Transport Controls.
//! - `service`: the media thread; turns readings into app state and events.
//! - Pure logic, unit-tested with the time passed in: `source` (which app,
//!   ads), `settle` (metadata debounce), `clock` (position model), `picker`,
//!   and `tracker`, which combines them per session.
//! - `events`: payloads sent to the frontend; `commands`: Tauri commands.
//! - `winrt_time`, `apps`: small helpers.

pub mod apps;
pub mod clock;
pub mod commands;
pub mod events;
pub mod gsmtc;
pub mod icon;
pub mod picker;
pub mod service;
pub mod settle;
pub mod source;
pub mod tracker;
pub mod winrt_time;

/// Playback status as Windows reports it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlayerStatus {
    Closed,
    Opened,
    Changing,
    Stopped,
    Playing,
    Paused,
}

/// One reading of a media session, converted to plain values.
#[derive(Clone, Debug, PartialEq)]
pub struct Reading {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub status: PlayerStatus,
    /// Reported playback rate; `None` when the app doesn't say (Spotify).
    pub rate: Option<f64>,
    pub position_ms: i64,
    /// Track length; 0 when unknown.
    pub end_ms: i64,
    /// When the app took its timeline snapshot (Unix ms); `None` if never.
    pub last_updated_ms: Option<i64>,
    /// When the session was read (Unix ms).
    pub read_at_ms: i64,
}
