//! Playback position model (PROMPT.md §4.2, adjusted by the Phase 1 probe).
//!
//! Windows doesn't stream the position. It hands out snapshots: "position P
//! at time T" (`LastUpdatedTime`). Between snapshots the position is
//! interpolated: `P + (now − T) × rate` while playing. On top of that:
//!
//! - **Seeks:** a snapshot more than 1.5 s away from the prediction.
//! - **Stalls** (probe finding B): the player says "Playing" but the position
//!   didn't move between two snapshots. The clock holds still until a
//!   snapshot shows movement again.
//! - **Track changes:** a snapshot taken well before the metadata changed
//!   belongs to the previous track, so the clock runs from 0 until a real one
//!   arrives. A snapshot whose duration differs from the current track's by
//!   more than 2 s is the *next* track's (Spotify sends the timeline before
//!   the title, finding C) and is left for that track.
//! - **No timeline** (finding A): only when a player gives no timeline at all
//!   (no duration and position 0 for 3 s while playing) does the clock count
//!   on its own. Long silences are normal: the YouTube Music app sends nothing
//!   for 30 s+ and stays accurate.
//!
//! Every method takes the time as an argument, so all of this is testable.

use serde::Serialize;

use super::{PlayerStatus, Reading};

/// A snapshot this far from the prediction is a seek (PROMPT.md §4.2).
pub const SEEK_THRESHOLD_MS: f64 = 1_500.0;
/// Two snapshots must be at least this far apart to judge a stall.
pub const STALL_MIN_GAP_MS: i64 = 400;
/// Playing with no timeline at all for this long switches to the local clock.
pub const NO_TIMELINE_AFTER_MS: i64 = 3_000;
/// While playing, a position confirmed this recently counts as exact.
pub const EXACT_MAX_AGE_MS: i64 = 5_000;
/// Snapshots older than the metadata change by more than this are the
/// previous track's.
pub const STALE_SNAPSHOT_SLACK_MS: i64 = 1_000;
/// Durations further apart than this belong to different tracks; smaller
/// changes are refinements (e.g. 171.000 s → 170.813 s).
pub const SAME_TRACK_DURATION_SLACK_MS: i64 = 2_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncQuality {
    /// Confirmed by the player within the last few seconds, or paused.
    Exact,
    /// Interpolated from an older snapshot (normal for the YouTube Music app).
    Interpolated,
    /// A best guess: stalled, no timeline, or no snapshot for this track yet.
    Estimated,
}

/// What a reading changed. Anything but `None` is worth telling the frontend.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClockEvent {
    None,
    /// A new snapshot confirmed or slightly corrected the position.
    Anchored,
    /// A new snapshot jumped by more than the seek threshold.
    Seeked,
    StallStarted,
    StallEnded,
    /// Play / pause / rate changed, or the clock switched to counting alone.
    StatusChanged,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Snapshot {
    at_ms: i64,
    position_ms: i64,
}

#[derive(Clone, Debug)]
pub struct Clock {
    anchor_position_ms: f64,
    anchor_at_ms: i64,
    playing: bool,
    rate: f64,
    stalled: bool,
    duration_ms: Option<i64>,
    last_snapshot: Option<Snapshot>,
    /// Snapshots taken before this belong to the previous track.
    ignore_before_ms: i64,
    /// When the player started "playing" without any timeline.
    no_timeline_since_ms: Option<i64>,
    local_fallback: bool,
}

impl Clock {
    /// Starts the clock for a track whose metadata changed at `changed_at_ms`.
    pub fn for_track(reading: &Reading, changed_at_ms: i64) -> Clock {
        let mut clock = Clock {
            anchor_position_ms: 0.0,
            anchor_at_ms: changed_at_ms,
            playing: reading.status == PlayerStatus::Playing,
            rate: reported_rate(reading),
            stalled: false,
            duration_ms: None,
            last_snapshot: None,
            ignore_before_ms: changed_at_ms - STALE_SNAPSHOT_SLACK_MS,
            no_timeline_since_ms: None,
            local_fallback: false,
        };
        clock.observe(reading);
        clock
    }

    /// Feeds the latest reading of the same track.
    pub fn observe(&mut self, reading: &Reading) -> ClockEvent {
        let now = reading.read_at_ms;
        let playing = reading.status == PlayerStatus::Playing;
        let rate = reported_rate(reading);

        // The next track's timeline, sent ahead of its title: not ours.
        if self.duration_ms.is_some_and(|d| {
            reading.end_ms > 0 && (reading.end_ms - d).abs() > SAME_TRACK_DURATION_SLACK_MS
        }) {
            return ClockEvent::None;
        }

        let stale = reading
            .last_updated_ms
            .is_some_and(|at| at < self.ignore_before_ms);
        let has_timeline = !stale && (reading.end_ms > 0 || reading.position_ms > 0);
        if !stale && reading.end_ms > 0 {
            self.duration_ms = Some(reading.end_ms);
        }

        // Finding A: count alone only if the player gives no timeline at all.
        if playing && !has_timeline {
            let since = *self.no_timeline_since_ms.get_or_insert(now);
            if !self.local_fallback && now - since >= NO_TIMELINE_AFTER_MS {
                self.local_fallback = true;
                self.set_status(now, playing, rate);
                return ClockEvent::StatusChanged;
            }
        } else {
            self.no_timeline_since_ms = None;
        }

        let fresh = reading
            .last_updated_ms
            .filter(|&at| !stale && self.last_snapshot.is_none_or(|s| s.at_ms != at));
        match fresh {
            // A paused reading without a timeline still says "stopped at P"
            // (Spotify right after launch), unless we've been counting alone:
            // then it would throw the counted position away.
            Some(at) if has_timeline || (!playing && !self.local_fallback) => {
                self.local_fallback = false;
                let snapshot = Snapshot {
                    at_ms: at,
                    position_ms: reading.position_ms,
                };
                self.adopt(snapshot, playing, rate)
            }
            _ if playing != self.playing || (rate - self.rate).abs() > 1e-6 => {
                self.set_status(now, playing, rate);
                ClockEvent::StatusChanged
            }
            _ => ClockEvent::None,
        }
    }

    /// Model position at `now_ms`, clamped to the track.
    pub fn position_at(&self, now_ms: i64) -> f64 {
        let elapsed = (now_ms - self.anchor_at_ms).max(0) as f64;
        let position = (self.anchor_position_ms + elapsed * self.effective_rate()).max(0.0);
        match self.duration_ms {
            Some(duration) => position.min(duration as f64),
            None => position,
        }
    }

    /// How fast the position advances: 0 when paused or stalled.
    pub fn effective_rate(&self) -> f64 {
        if self.playing && !self.stalled {
            self.rate
        } else {
            0.0
        }
    }

    pub fn quality(&self, now_ms: i64) -> SyncQuality {
        match self.last_snapshot {
            _ if self.local_fallback || self.stalled => SyncQuality::Estimated,
            None => SyncQuality::Estimated,
            Some(_) if !self.playing => SyncQuality::Exact,
            Some(s) if now_ms - s.at_ms <= EXACT_MAX_AGE_MS => SyncQuality::Exact,
            Some(_) => SyncQuality::Interpolated,
        }
    }

    /// The player's own status ("Playing" even while stalled).
    pub fn is_playing(&self) -> bool {
        self.playing
    }

    pub fn is_stalled(&self) -> bool {
        self.stalled
    }

    pub fn duration_ms(&self) -> Option<i64> {
        self.duration_ms
    }

    /// When the latest snapshot used was taken (Unix ms).
    pub fn last_snapshot_ms(&self) -> Option<i64> {
        self.last_snapshot.map(|s| s.at_ms)
    }

    fn adopt(&mut self, snapshot: Snapshot, playing: bool, rate: f64) -> ClockEvent {
        let mut event = ClockEvent::Anchored;
        if let Some(prev) = self.last_snapshot {
            let gap = snapshot.at_ms - prev.at_ms;
            let moved = (snapshot.position_ms - prev.position_ms) as f64;
            let expected = gap as f64 * rate;
            let both_playing = playing && self.playing && expected > 0.0;
            if both_playing
                && !self.stalled
                && gap >= STALL_MIN_GAP_MS
                && moved.abs() < 0.25 * expected
            {
                self.stalled = true;
                event = ClockEvent::StallStarted;
            } else if self.stalled
                && (moved.abs() >= SEEK_THRESHOLD_MS || (gap > 0 && moved >= 0.5 * expected))
            {
                self.stalled = false;
                event = ClockEvent::StallEnded;
            } else {
                let predicted = self.position_at(snapshot.at_ms);
                if (snapshot.position_ms as f64 - predicted).abs() > SEEK_THRESHOLD_MS {
                    event = ClockEvent::Seeked;
                }
            }
        }
        if !playing {
            self.stalled = false;
        }
        self.anchor_position_ms = snapshot.position_ms as f64;
        self.anchor_at_ms = snapshot.at_ms;
        self.last_snapshot = Some(snapshot);
        self.playing = playing;
        self.rate = rate;
        event
    }

    /// Play/pause/rate changed without a new snapshot: continue from the
    /// model's current position.
    fn set_status(&mut self, now_ms: i64, playing: bool, rate: f64) {
        self.anchor_position_ms = self.position_at(now_ms);
        self.anchor_at_ms = now_ms;
        self.playing = playing;
        self.rate = rate;
        if !playing {
            self.stalled = false;
        }
    }
}

/// Spotify reports no rate (assume 1.0); browsers report 0.0 while paused or
/// seeking (finding I), which correctly freezes the clock.
fn reported_rate(reading: &Reading) -> f64 {
    reading
        .rate
        .filter(|r| r.is_finite() && *r >= 0.0)
        .unwrap_or(1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAYING: PlayerStatus = PlayerStatus::Playing;
    const PAUSED: PlayerStatus = PlayerStatus::Paused;

    fn reading(
        status: PlayerStatus,
        pos: i64,
        end: i64,
        updated: Option<i64>,
        now: i64,
    ) -> Reading {
        Reading {
            title: "Song".into(),
            artist: "Artist".into(),
            album: String::new(),
            status,
            rate: None,
            position_ms: pos,
            end_ms: end,
            last_updated_ms: updated,
            read_at_ms: now,
        }
    }

    /// A clock playing a track of length `end` from `pos`, snapshot taken at `at`.
    fn playing_at(pos: i64, end: i64, at: i64) -> Clock {
        Clock::for_track(&reading(PLAYING, pos, end, Some(at), at), at)
    }

    #[test]
    fn interpolates_while_playing() {
        let clock = playing_at(10_000, 200_000, 1_000);
        assert_eq!(clock.position_at(3_500), 12_500.0);
        assert_eq!(clock.quality(3_500), SyncQuality::Exact);
    }

    #[test]
    fn long_silence_is_interpolated_not_estimated() {
        // The YouTube Music app sent nothing for 35 s and stayed accurate.
        let mut clock = playing_at(3_141, 170_813, 9_530);
        let same = reading(PLAYING, 3_141, 170_813, Some(9_530), 44_500);
        assert_eq!(clock.observe(&same), ClockEvent::None);
        assert_eq!(clock.position_at(44_500), 3_141.0 + 34_970.0);
        assert_eq!(clock.quality(44_500), SyncQuality::Interpolated);
    }

    #[test]
    fn pause_freezes_and_resume_continues() {
        let mut clock = playing_at(10_000, 200_000, 0);
        let paused = reading(PAUSED, 12_000, 200_000, Some(2_000), 2_050);
        assert_eq!(clock.observe(&paused), ClockEvent::Anchored);
        assert_eq!(clock.position_at(9_000), 12_000.0);
        assert_eq!(clock.quality(9_000), SyncQuality::Exact);
        let resumed = reading(PLAYING, 12_000, 200_000, Some(10_000), 10_010);
        clock.observe(&resumed);
        assert_eq!(clock.position_at(11_000), 13_000.0);
    }

    #[test]
    fn status_change_without_snapshot_reanchors() {
        let mut clock = playing_at(10_000, 200_000, 0);
        let paused = reading(PAUSED, 10_000, 200_000, Some(0), 4_000);
        assert_eq!(clock.observe(&paused), ClockEvent::StatusChanged);
        assert_eq!(clock.position_at(8_000), 14_000.0);
    }

    #[test]
    fn rate_is_respected_and_zero_freezes() {
        let mut r = reading(PLAYING, 0, 200_000, Some(0), 0);
        r.rate = Some(2.0);
        assert_eq!(Clock::for_track(&r, 0).position_at(1_000), 2_000.0);
        // Browsers report rate 0 while seeking, status still "Playing".
        r.rate = Some(0.0);
        let clock = Clock::for_track(&r, 0);
        assert_eq!(clock.position_at(5_000), 0.0);
        assert_eq!(clock.effective_rate(), 0.0);
    }

    #[test]
    fn small_corrections_anchor_and_big_jumps_are_seeks() {
        let mut clock = playing_at(0, 200_000, 0);
        let close = reading(PLAYING, 4_480, 200_000, Some(4_500), 4_510);
        assert_eq!(clock.observe(&close), ClockEvent::Anchored);
        let seek = reading(PLAYING, 60_000, 200_000, Some(6_000), 6_010);
        assert_eq!(clock.observe(&seek), ClockEvent::Seeked);
        assert_eq!(clock.position_at(7_000), 61_000.0);
        // Replaying the same song: a jump back to the start.
        let restart = reading(PLAYING, 0, 200_000, Some(8_000), 8_010);
        assert_eq!(clock.observe(&restart), ClockEvent::Seeked);
    }

    #[test]
    fn a_frozen_position_while_playing_is_a_stall() {
        // Spotify, probe t+249 s: "Playing" but stuck at 43 870 ms.
        let mut clock = playing_at(43_870, 237_000, 249_240);
        let stuck = reading(PLAYING, 43_870, 236_533, Some(249_890), 250_000);
        assert_eq!(clock.observe(&stuck), ClockEvent::StallStarted);
        assert_eq!(clock.position_at(254_000), 43_870.0);
        assert_eq!(clock.quality(254_000), SyncQuality::Estimated);
        let still = reading(PLAYING, 43_870, 236_533, Some(254_400), 254_500);
        assert_eq!(clock.observe(&still), ClockEvent::Anchored);
        // Any snapshot that shows movement ends it, even one 60 ms later.
        let moving = reading(PLAYING, 43_930, 236_533, Some(254_460), 254_470);
        assert_eq!(clock.observe(&moving), ClockEvent::StallEnded);
        assert_eq!(clock.position_at(255_460), 44_930.0);
    }

    #[test]
    fn regular_heartbeats_are_not_stalls() {
        let mut clock = playing_at(1_319, 244_684, 314_760);
        let next = reading(PLAYING, 5_822, 244_684, Some(319_270), 319_300);
        assert_eq!(clock.observe(&next), ClockEvent::Anchored);
        assert!(!clock.is_stalled());
    }

    #[test]
    fn stale_snapshot_from_previous_track_is_ignored() {
        // Metadata changed at 100 000; the only snapshot is from 90 000.
        let r = reading(PLAYING, 150_000, 240_000, Some(90_000), 100_400);
        let mut clock = Clock::for_track(&r, 100_000);
        assert_eq!(clock.position_at(101_000), 1_000.0);
        assert_eq!(clock.duration_ms(), None);
        assert_eq!(clock.quality(101_000), SyncQuality::Estimated);
        let real = reading(PLAYING, 1_200, 180_000, Some(101_200), 101_300);
        assert_eq!(clock.observe(&real), ClockEvent::Anchored);
        assert_eq!(clock.duration_ms(), Some(180_000));
        assert_eq!(clock.quality(101_300), SyncQuality::Exact);
    }

    #[test]
    fn timeline_sent_just_before_the_title_is_used() {
        // Spotify, probe t+312 s: new timeline at 312 540, title at 312 850.
        let r = reading(PLAYING, 0, 245_000, Some(312_540), 313_250);
        let clock = Clock::for_track(&r, 312_850);
        assert_eq!(clock.position_at(313_250), 710.0);
        assert_eq!(clock.duration_ms(), Some(245_000));
    }

    #[test]
    fn next_tracks_timeline_is_left_alone() {
        let mut clock = playing_at(100_000, 237_000, 0);
        // Old title still showing, but the duration is another track's.
        let next = reading(PLAYING, 0, 245_000, Some(1_000), 1_010);
        assert_eq!(clock.observe(&next), ClockEvent::None);
        assert_eq!(clock.position_at(1_010), 101_010.0);
        assert_eq!(clock.duration_ms(), Some(237_000));
        // A refined duration (< 2 s change) is still this track.
        let refined = reading(PLAYING, 101_500, 236_533, Some(1_500), 1_510);
        assert_eq!(clock.observe(&refined), ClockEvent::Anchored);
        assert_eq!(clock.duration_ms(), Some(236_533));
    }

    #[test]
    fn no_timeline_at_all_falls_back_to_counting() {
        let r = |status, now| reading(status, 0, 0, Some(now), now);
        let mut clock = Clock::for_track(&r(PLAYING, 1_000), 1_000);
        assert_eq!(clock.observe(&r(PLAYING, 2_000)), ClockEvent::None);
        assert_eq!(clock.observe(&r(PLAYING, 4_000)), ClockEvent::StatusChanged);
        assert_eq!(clock.quality(4_000), SyncQuality::Estimated);
        assert_eq!(clock.position_at(6_000), 5_000.0);
        // Pausing freezes the counted position instead of jumping to the
        // player's meaningless 0, and resuming continues from it.
        assert_eq!(clock.observe(&r(PAUSED, 6_000)), ClockEvent::StatusChanged);
        assert_eq!(clock.position_at(9_000), 5_000.0);
        assert_eq!(clock.quality(9_000), SyncQuality::Estimated);
        clock.observe(&r(PLAYING, 9_000));
        assert_eq!(clock.position_at(10_000), 6_000.0);
    }

    #[test]
    fn paused_without_timeline_before_playing_is_zero() {
        // Spotify right after launch: paused, position 0, no duration.
        let r = reading(PAUSED, 0, 0, Some(132_880), 133_000);
        let clock = Clock::for_track(&r, 132_000);
        assert_eq!(clock.position_at(140_000), 0.0);
        assert_eq!(clock.quality(140_000), SyncQuality::Exact);
    }

    #[test]
    fn position_is_clamped_to_the_track() {
        let clock = playing_at(199_000, 200_000, 0);
        assert_eq!(clock.position_at(10_000), 200_000.0);
    }
}
