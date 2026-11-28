//! Per-session state: the settled track and its clock.
//!
//! Each reading goes through the settler (has the title/artist been stable
//! for 400 ms?) and then either starts a new [`Track`] or feeds the current
//! track's [`Clock`]. Pure, with the time passed in, so the replay test can
//! drive it with a real recording exactly as the media thread does.

use super::clock::{Clock, ClockEvent};
use super::settle::{Identity, Settled, Settler};
use super::source::{SourceKind, TrackCategory, categorize, provisional_track_key};
use super::{PlayerStatus, Reading};

/// A settled track.
#[derive(Clone, Debug)]
pub struct Track {
    pub identity: Identity,
    pub key: String,
    pub album: String,
    pub category: TrackCategory,
    pub clock: Clock,
}

/// What one reading changed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Update {
    /// A different track (or none) has settled.
    pub track_settled: bool,
    pub clock: ClockEvent,
}

#[derive(Debug)]
pub struct SessionTracker {
    kind: SourceKind,
    settler: Settler,
    track: Option<Track>,
    playing: bool,
    playing_since_ms: Option<i64>,
}

impl SessionTracker {
    pub fn new(kind: SourceKind) -> Self {
        SessionTracker {
            kind,
            settler: Settler::default(),
            track: None,
            playing: false,
            playing_since_ms: None,
        }
    }

    pub fn update(&mut self, reading: &Reading) -> Update {
        let now = reading.read_at_ms;
        self.playing = reading.status == PlayerStatus::Playing;
        self.playing_since_ms = match (self.playing, self.playing_since_ms) {
            (true, None) => Some(now),
            (true, since) => since,
            (false, _) => None,
        };

        let identity = Identity::from_metadata(&reading.title, &reading.artist);
        match self.settler.observe(identity, now) {
            Settled::Yes {
                identity,
                changed_at_ms,
            } => {
                self.track = identity.map(|id| self.start_track(id, reading, changed_at_ms));
                Update {
                    track_settled: true,
                    clock: ClockEvent::None,
                }
            }
            Settled::No => {
                let kind = self.kind;
                let clock = match self.track.as_mut() {
                    Some(track) => {
                        let event = track.clock.observe(reading);
                        // Details that arrive late: the album (only filled in,
                        // never replaced: during a skip the next song's album
                        // can show up before its title) and the duration.
                        if track.album.is_empty() {
                            track.album = reading.album.trim().to_owned();
                        }
                        track.category = categorize(
                            kind,
                            &track.identity.title,
                            &track.identity.artist,
                            track.clock.duration_ms(),
                        );
                        event
                    }
                    None => ClockEvent::None,
                };
                Update {
                    track_settled: false,
                    clock,
                }
            }
        }
    }

    fn start_track(&self, identity: Identity, reading: &Reading, changed_at_ms: i64) -> Track {
        let clock = Clock::for_track(reading, changed_at_ms);
        Track {
            key: provisional_track_key(&identity.title, &identity.artist),
            category: categorize(
                self.kind,
                &identity.title,
                &identity.artist,
                clock.duration_ms(),
            ),
            album: reading.album.trim().to_owned(),
            identity,
            clock,
        }
    }

    pub fn kind(&self) -> SourceKind {
        self.kind
    }

    pub fn track(&self) -> Option<&Track> {
        self.track.as_ref()
    }

    /// The player's own status from the latest reading.
    pub fn is_playing(&self) -> bool {
        self.playing
    }

    pub fn playing_since_ms(&self) -> Option<i64> {
        self.playing_since_ms
    }

    /// When a pending track change will settle, if one is pending.
    pub fn deadline_ms(&self) -> Option<i64> {
        self.settler.deadline_ms()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(title: &str, album: &str, status: PlayerStatus, end: i64, now: i64) -> Reading {
        Reading {
            title: title.into(),
            artist: "Artist".into(),
            album: album.into(),
            status,
            rate: None,
            position_ms: 1_000,
            end_ms: end,
            last_updated_ms: Some(now),
            read_at_ms: now,
        }
    }

    #[test]
    fn a_track_starts_once_its_metadata_settles() {
        let mut t = SessionTracker::new(SourceKind::Spotify);
        let first = t.update(&reading("Song", "", PlayerStatus::Playing, 200_000, 0));
        assert!(!first.track_settled);
        assert!(t.track().is_none());
        assert_eq!(t.deadline_ms(), Some(400));
        let settled = t.update(&reading("Song", "", PlayerStatus::Playing, 200_000, 400));
        assert!(settled.track_settled);
        assert_eq!(t.track().unwrap().identity.title, "Song");
        assert_eq!(t.track().unwrap().category, TrackCategory::Music);
    }

    #[test]
    fn album_fills_in_late_but_is_never_replaced() {
        let mut t = SessionTracker::new(SourceKind::Spotify);
        t.update(&reading("Song", "", PlayerStatus::Playing, 200_000, 0));
        t.update(&reading("Song", "", PlayerStatus::Playing, 200_000, 400));
        t.update(&reading(
            "Song",
            "Album",
            PlayerStatus::Playing,
            200_000,
            900,
        ));
        assert_eq!(t.track().unwrap().album, "Album");
        // Skipping: the next song's album shows up before its title.
        t.update(&reading(
            "Song",
            "Next Album",
            PlayerStatus::Playing,
            200_000,
            1_500,
        ));
        assert_eq!(t.track().unwrap().album, "Album");
    }

    #[test]
    fn playing_since_tracks_the_latest_start() {
        let mut t = SessionTracker::new(SourceKind::Ytm);
        t.update(&reading("Song", "", PlayerStatus::Paused, 200_000, 0));
        assert_eq!(t.playing_since_ms(), None);
        t.update(&reading("Song", "", PlayerStatus::Playing, 200_000, 1_000));
        t.update(&reading("Song", "", PlayerStatus::Playing, 200_000, 2_000));
        assert_eq!(t.playing_since_ms(), Some(1_000));
        assert!(t.is_playing());
        t.update(&reading("Song", "", PlayerStatus::Paused, 200_000, 3_000));
        assert_eq!(t.playing_since_ms(), None);
    }
}
