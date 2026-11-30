//! What the lyrics service sends to the frontend: `lyrics://loaded` with a
//! [`LyricsPayload`], and short `lyrics://notice` messages (e.g. after a file
//! drop). Mirrored by hand in `src/lyrics/types.ts`: keep both in sync.
//!
//! Lines arrive parsed but not word-timed: the frontend estimates word
//! timing because it has the browser's word segmenter, which splits
//! Japanese, Chinese and Thai text correctly (DECISIONS.md D-024).

use serde::Serialize;

use super::lrc::{self, LrcLine};

pub const LYRICS_LOADED: &str = "lyrics://loaded";
pub const LYRICS_NOTICE: &str = "lyrics://notice";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LyricsStatus {
    Loading,
    Found,
    NotFound,
    Instrumental,
    /// LRCLIB couldn't be reached; nothing cached either.
    Error,
    /// An ad, or the player hasn't said the artist yet: no lookup.
    Skipped,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LyricsSource {
    Lrclib,
    /// A .lrc file you dropped onto the window.
    Local,
    Cache,
}

/// Who set a song's sync offset.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OffsetSource {
    /// Auto-sync, from the audio.
    Auto,
    /// You (auto-sync then leaves the song alone).
    Manual,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsPayload {
    /// The playing track (matches `TrackInfo.trackKey`).
    pub track_key: String,
    /// The song in the cache / your files (DECISIONS.md D-023).
    pub lyrics_key: String,
    pub status: LyricsStatus,
    pub source: Option<LyricsSource>,
    /// `true`: `lines` are timed. `false`: `plain` holds untimed text.
    pub synced: bool,
    pub lines: Vec<LrcLine>,
    pub plain: Option<String>,
    /// Your sync offset for this song, in ms (+ = lyrics earlier).
    pub offset_ms: i64,
    /// Who chose that offset: auto-sync, you, or nobody yet (null).
    pub offset_source: Option<OffsetSource>,
    pub lrclib_id: Option<i64>,
    pub message: Option<String>,
}

impl LyricsPayload {
    pub fn status(track_key: &str, lyrics_key: &str, status: LyricsStatus, offset_ms: i64) -> Self {
        LyricsPayload {
            track_key: track_key.to_owned(),
            lyrics_key: lyrics_key.to_owned(),
            status,
            source: None,
            synced: false,
            lines: Vec::new(),
            plain: None,
            offset_ms,
            offset_source: None,
            lrclib_id: None,
            message: None,
        }
    }

    pub fn with_message(mut self, message: impl Into<String>) -> Self {
        self.message = Some(message.into());
        self
    }

    pub fn with_source(mut self, source: LyricsSource) -> Self {
        if self.status == LyricsStatus::Found || self.status == LyricsStatus::Instrumental {
            self.source = Some(source);
        }
        self
    }

    /// Lyrics text from any source: LRC with timestamps becomes timed lines,
    /// anything else is shown as plain (unsynced) text.
    pub fn from_text(
        track_key: &str,
        lyrics_key: &str,
        text: &str,
        source: LyricsSource,
        offset_ms: i64,
    ) -> Self {
        let mut payload = Self::status(track_key, lyrics_key, LyricsStatus::Found, offset_ms);
        payload.source = Some(source);
        let lines = lrc::parse(text);
        if lrc::is_synced(&lines) {
            payload.synced = true;
            payload.lines = lines;
        } else {
            let plain = lrc::plain_text(text);
            if plain.is_empty() {
                payload.status = LyricsStatus::NotFound;
                payload.source = None;
            } else {
                payload.plain = Some(plain);
            }
        }
        payload
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsNotice {
    pub message: String,
    pub is_error: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrc_text_becomes_timed_lines() {
        let p = LyricsPayload::from_text("t", "k", "[00:01.00]hello", LyricsSource::Lrclib, 0);
        assert_eq!(p.status, LyricsStatus::Found);
        assert!(p.synced);
        assert_eq!(p.lines.len(), 1);
        assert_eq!(p.plain, None);
    }

    #[test]
    fn plain_text_stays_plain() {
        let p = LyricsPayload::from_text("t", "k", "line one\nline two", LyricsSource::Local, 0);
        assert_eq!(p.status, LyricsStatus::Found);
        assert!(!p.synced);
        assert_eq!(p.plain.as_deref(), Some("line one\nline two"));
    }

    #[test]
    fn empty_text_is_not_found() {
        let p = LyricsPayload::from_text("t", "k", "[ar:Someone]\n", LyricsSource::Local, 0);
        assert_eq!(p.status, LyricsStatus::NotFound);
        assert_eq!(p.source, None);
    }
}
