//! Replays the (anonymised) Phase 1 probe recording through the same
//! per-session logic the media thread uses, and checks the behaviours the
//! probe report found: long silences stay accurate, Spotify's stall is
//! caught, its out-of-order track change lands on the right timeline, and
//! half-loaded metadata isn't treated as a song.

use nocturne_lib::media::clock::{ClockEvent, SyncQuality};
use nocturne_lib::media::source::{SourceKind, TrackCategory};
use nocturne_lib::media::tracker::SessionTracker;
use nocturne_lib::media::{PlayerStatus, Reading};
use serde_json::Value;

const FIXTURE: &str = include_str!("fixtures/probe-2026-11-26.jsonl");

/// (source, reading) rows; times are ms since the recording started.
fn rows() -> Vec<(SourceKind, Reading)> {
    FIXTURE
        .lines()
        .filter(|line| !line.starts_with('#') && !line.trim().is_empty())
        .map(|line| {
            let v: Value = serde_json::from_str(line).expect("fixture row is JSON");
            let kind = match v[1].as_str().unwrap() {
                "spotify" => SourceKind::Spotify,
                "ytm" => SourceKind::Ytm,
                other => panic!("unexpected source {other}"),
            };
            let status = match v[4].as_str().unwrap() {
                "Playing" => PlayerStatus::Playing,
                "Paused" => PlayerStatus::Paused,
                "Stopped" => PlayerStatus::Stopped,
                "Changing" => PlayerStatus::Changing,
                "Opened" => PlayerStatus::Opened,
                _ => PlayerStatus::Closed,
            };
            let reading = Reading {
                title: v[2].as_str().unwrap().to_owned(),
                artist: v[3].as_str().unwrap().to_owned(),
                album: String::new(),
                status,
                rate: v[5].as_f64(),
                position_ms: v[6].as_i64().unwrap(),
                end_ms: v[7].as_i64().unwrap(),
                last_updated_ms: v[8].as_i64(),
                read_at_ms: v[0].as_i64().unwrap(),
            };
            (kind, reading)
        })
        .collect()
}

#[test]
fn youtube_music_app_stays_accurate_through_long_silences() {
    let mut ytm = SessionTracker::new(SourceKind::Ytm);
    let mut was_playing = false;
    let mut checked_pause = false;
    let mut checked_quality = false;
    for (_, r) in rows().into_iter().filter(|(k, _)| *k == SourceKind::Ytm) {
        // The pause snapshot came 35 s after the previous one: check what
        // the model predicted for that moment before taking the new value.
        if was_playing && r.status == PlayerStatus::Paused && !checked_pause {
            let clock = &ytm.track().expect("track settled").clock;
            let at = r.last_updated_ms.unwrap();
            let error = r.position_ms as f64 - clock.position_at(at);
            assert!(
                error.abs() < 50.0,
                "prediction off by {error} ms after 35 s"
            );
            checked_pause = true;
        }
        if r.read_at_ms >= 40_000 && !checked_quality {
            let quality = ytm.track().unwrap().clock.quality(r.read_at_ms);
            assert_eq!(
                quality,
                SyncQuality::Interpolated,
                "a long silence isn't a stale timeline"
            );
            checked_quality = true;
        }
        let update = ytm.update(&r);
        assert_ne!(
            update.clock,
            ClockEvent::StallStarted,
            "no stalls in this recording"
        );
        was_playing = r.status == PlayerStatus::Playing;
    }
    assert!(checked_pause && checked_quality);
    let track = ytm.track().unwrap();
    assert_eq!(track.category, TrackCategory::Music);
    assert_eq!(track.clock.duration_ms(), Some(170_813)); // refined, same track
}

#[test]
fn spotify_stall_track_change_and_incomplete_metadata() {
    let mut spotify = SessionTracker::new(SourceKind::Spotify);
    let mut stall_at = None;
    let mut categories = Vec::new();
    let mut third_track_checked = false;
    let mut max_correction: f64 = 0.0;
    for (_, r) in rows()
        .into_iter()
        .filter(|(k, _)| *k == SourceKind::Spotify)
    {
        // During steady playback, every new snapshot should agree with the
        // model to well under a lyric-word's length.
        if (315_000..346_000).contains(&r.read_at_ms)
            && let Some(track) = spotify.track()
            && r.last_updated_ms != track.clock.last_snapshot_ms()
        {
            let at = r.last_updated_ms.unwrap();
            let correction = (r.position_ms as f64 - track.clock.position_at(at)).abs();
            max_correction = max_correction.max(correction);
        }

        let update = spotify.update(&r);
        if update.clock == ClockEvent::StallStarted {
            stall_at.get_or_insert(r.read_at_ms);
        }
        if update.track_settled {
            let track = spotify.track();
            categories.push(track.map(|t| t.category));
            if let Some(t) = track
                && t.identity.title == "Title 3"
            {
                // Settled on the new track's own timeline (pos ~0, its
                // duration), not the previous track's 43.9 s / 237 s.
                assert!(t.clock.position_at(r.read_at_ms) < 2_000.0);
                assert_eq!(t.clock.duration_ms(), Some(244_684));
                third_track_checked = true;
            }
        }
    }
    let stall_at = stall_at.expect("the stall at ~250 s is detected");
    assert!(
        (249_000..=251_000).contains(&stall_at),
        "stall detected at {stall_at}"
    );
    assert!(
        max_correction < 100.0,
        "steady-state correction {max_correction} ms"
    );
    assert!(third_track_checked);
    // Title without artist after launch, then nothing, then two real songs.
    assert_eq!(
        categories,
        vec![
            Some(TrackCategory::Incomplete),
            None,
            Some(TrackCategory::Music),
            Some(TrackCategory::Music)
        ]
    );
}
