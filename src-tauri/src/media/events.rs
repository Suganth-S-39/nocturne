//! Payloads the media thread sends to the frontend, and their event names
//! (PROMPT.md §3). Mirrored by hand in `src/media/types.ts`: keep both in sync.

use serde::Serialize;

use super::clock::SyncQuality;
use crate::art::AlbumArt;
use super::source::{SourceKind, TrackCategory};

pub const TRACK_CHANGED: &str = "track://changed";
pub const PLAYBACK_STATE: &str = "playback://state";
pub const SOURCES_LIST: &str = "sources://list";

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackInfo {
    pub track_key: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<i64>,
    pub source_app_id: String,
    pub source_kind: SourceKind,
    pub category: TrackCategory,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    /// `None` when the active source has no track loaded.
    pub track_key: Option<String>,
    /// Position at `sampled_at_unix_ms`.
    pub position_ms: f64,
    pub sampled_at_unix_ms: i64,
    /// The player's own status ("playing" even while stalled).
    pub is_playing: bool,
    /// How fast the position advances: 0 while paused or stalled.
    pub rate: f64,
    pub quality: SyncQuality,
    pub stalled: bool,
    /// When the player last confirmed the position (Unix ms).
    pub last_snapshot_unix_ms: Option<i64>,
}

impl PlaybackState {
    /// Same state apart from the position moving on as expected.
    pub fn same_shape(&self, other: &PlaybackState) -> bool {
        self.track_key == other.track_key
            && self.is_playing == other.is_playing
            && self.rate == other.rate
            && self.quality == other.quality
            && self.stalled == other.stalled
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceStatus {
    Playing,
    Paused,
    /// Running, but nothing loaded.
    Idle,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub source_app_id: String,
    pub kind: SourceKind,
    pub display_name: String,
    pub status: SourceStatus,
    pub is_active: bool,
    pub is_pinned: bool,
}

/// Everything the frontend needs to catch up (`media_get_state`).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub track: Option<TrackInfo>,
    pub playback: Option<PlaybackState>,
    pub sources: Vec<SourceInfo>,
    /// The current song's cover and colours (`palette://album`); kept until
    /// the next song's arrive, so the stage doesn't flash to Dusk between.
    pub album: Option<AlbumArt>,
}
