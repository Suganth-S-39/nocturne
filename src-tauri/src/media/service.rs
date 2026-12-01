//! The media thread.
//!
//! One dedicated thread owns everything that touches Windows' media API:
//!
//! - WinRT change events fire on thread-pool threads and only post a message
//!   here, so all state lives on this one thread: no locks around the logic.
//! - On every wake-up (a change event, a settle deadline, or the 1 s tick)
//!   it re-reads the supported sessions, feeds each [`SessionTracker`],
//!   picks the active one and emits what changed: `track://changed`,
//!   `playback://state` (also every second while playing, PROMPT.md §3) and
//!   `sources://list`.
//! - The latest [`MediaState`] is also kept in a shared copy for the
//!   `media_get_state` command, so a freshly loaded window can catch up.

use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use windows::Media::Control::GlobalSystemMediaTransportControlsSession as Session;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};

use super::apps;
use super::clock::{ClockEvent, SyncQuality};
use crate::art::{ALBUM_ART, AlbumArt, ArtWorker};
use super::events::{
    MediaState, PLAYBACK_STATE, PlaybackState, SOURCES_LIST, SourceInfo, SourceStatus,
    TRACK_CHANGED, TrackInfo,
};
use super::gsmtc::{self, Gsmtc, Subscription};
use super::picker::{self, Candidate};
use super::source::{SourceKind, classify};
use super::tracker::SessionTracker;

/// Re-read and heartbeat interval.
const TICK_MS: i64 = 1_000;

/// Messages to the media thread.
pub enum Msg {
    /// An app opened or closed a media session.
    SessionsChanged,
    /// A session's metadata, playback or timeline changed.
    SessionChanged,
    /// Keep this source active (`None` unpins).
    Pin(Option<String>),
    /// Re-read and re-send everything.
    Resync,
    /// The album art worker's result for a song.
    AlbumArt(AlbumArt),
}

/// Handle kept in Tauri's managed state.
pub struct MediaHandle {
    tx: Sender<Msg>,
    state: Arc<RwLock<MediaState>>,
}

impl MediaHandle {
    pub fn state(&self) -> MediaState {
        self.state.read().map(|s| s.clone()).unwrap_or_default()
    }

    /// The live state itself, for readers on other threads (auto-sync maps
    /// audio times to song positions with it).
    pub fn shared(&self) -> Arc<RwLock<MediaState>> {
        self.state.clone()
    }

    pub fn send(&self, msg: Msg) {
        let _ = self.tx.send(msg);
    }
}

/// Called with the active track whenever it (or its details) changes.
pub type TrackListener = Box<dyn Fn(Option<TrackInfo>) + Send>;

/// Starts the media thread. `on_track` hears every track change (the
/// lyrics service uses it).
pub fn start(app: AppHandle, on_track: impl Fn(Option<TrackInfo>) + Send + 'static) -> MediaHandle {
    let (tx, rx) = mpsc::channel();
    let state = Arc::new(RwLock::new(MediaState::default()));
    let handle = MediaHandle {
        tx: tx.clone(),
        state: state.clone(),
    };
    let on_track: TrackListener = Box::new(on_track);
    thread::Builder::new()
        .name("media".into())
        .spawn(move || run(app, tx, rx, state, on_track))
        .expect("failed to start the media thread");
    handle
}

struct Source {
    session: Session,
    /// Held so the change events stay subscribed; dropping it unsubscribes.
    _subscription: Subscription,
    tracker: SessionTracker,
    display_name: String,
}

struct Service {
    app: AppHandle,
    tx: Sender<Msg>,
    shared: Arc<RwLock<MediaState>>,
    sources: HashMap<String, Source>,
    /// Display names by app id, unsupported apps included, so the shell
    /// lookup isn't repeated on every session change.
    names: HashMap<String, Option<String>>,
    pinned: Option<String>,
    active: Option<String>,
    /// What the frontend has been sent.
    sent: MediaState,
    next_heartbeat_ms: i64,
    resend_all: bool,
    on_track: TrackListener,
    /// Reads album covers on its own thread.
    art: ArtWorker,
    /// The song whose cover was last asked for.
    art_for: Option<String>,
    /// The latest cover and colours (kept until the next song's arrive).
    album: Option<AlbumArt>,
}

fn run(
    app: AppHandle,
    tx: Sender<Msg>,
    rx: Receiver<Msg>,
    shared: Arc<RwLock<MediaState>>,
    on_track: TrackListener,
) {
    // SAFETY: initialises COM for this thread only (multithreaded apartment),
    // which the WinRT media API and the shell name lookup need.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let gsmtc = loop {
        let notify = tx.clone();
        match Gsmtc::connect(move || {
            let _ = notify.send(Msg::SessionsChanged);
        }) {
            Ok(gsmtc) => break gsmtc,
            Err(error) => {
                log(&format!("media API unavailable ({error}); retrying in 5 s"));
                thread::sleep(Duration::from_secs(5));
            }
        }
    };

    let art_tx = tx.clone();
    let art = ArtWorker::start(move |found| {
        let _ = art_tx.send(Msg::AlbumArt(found));
    });
    let mut service = Service {
        app,
        tx,
        shared,
        sources: HashMap::new(),
        names: HashMap::new(),
        pinned: None,
        active: None,
        sent: MediaState::default(),
        next_heartbeat_ms: 0,
        resend_all: true,
        on_track,
        art,
        art_for: None,
        album: None,
    };
    service.refresh_sessions(&gsmtc);

    loop {
        let now = unix_now_ms();
        let wait = (service.next_wake_ms(now) - now).clamp(5, TICK_MS);
        match rx.recv_timeout(Duration::from_millis(wait as u64)) {
            Ok(msg) => {
                // Coalesce a burst (Spotify fires ~10 events per track change).
                service.handle(msg, &gsmtc);
                while let Ok(msg) = rx.try_recv() {
                    service.handle(msg, &gsmtc);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        service.tick(unix_now_ms());
    }
}

impl Service {
    fn handle(&mut self, msg: Msg, gsmtc: &Gsmtc) {
        match msg {
            Msg::SessionsChanged => self.refresh_sessions(gsmtc),
            Msg::SessionChanged => {} // the tick re-reads everything
            Msg::Pin(id) => self.pinned = id,
            Msg::Resync => {
                self.resend_all = true;
                self.art_for = None; // look at the cover again too
            }
            // Only the current song's cover counts.
            Msg::AlbumArt(found) => {
                if self.art_for.as_deref() == Some(found.track_key.as_str()) {
                    self.album = Some(found);
                }
            }
        }
    }

    /// Asks for each new song's cover; with no song, there's no cover.
    fn follow_cover(&mut self, track: Option<&TrackInfo>) {
        let key = track.map(|t| t.track_key.clone());
        if key == self.art_for {
            return;
        }
        self.art_for = key.clone();
        let source = self.active.as_ref().and_then(|id| self.sources.get(id));
        match (key, source) {
            (Some(key), Some(source)) => self.art.request(key, source.session.clone()),
            _ => self.album = None,
        }
    }

    /// Tracks the supported sessions (Spotify, the YouTube Music app). An
    /// app that restarted gets fresh subscriptions but keeps its state.
    fn refresh_sessions(&mut self, gsmtc: &Gsmtc) {
        let mut seen = HashSet::new();
        for (aumid, session) in gsmtc.sessions() {
            let name = self
                .names
                .entry(aumid.clone())
                .or_insert_with(|| apps::display_name(&aumid))
                .clone();
            let Some(kind) = classify(&aumid, name.as_deref()) else {
                continue;
            };
            let tx = self.tx.clone();
            let Ok(subscription) = Subscription::new(&session, move || {
                let _ = tx.send(Msg::SessionChanged);
            }) else {
                continue;
            };
            seen.insert(aumid.clone());
            match self.sources.get_mut(&aumid) {
                Some(source) => {
                    source.session = session;
                    source._subscription = subscription;
                }
                None => {
                    log(&format!("source found: {aumid} ({kind:?})"));
                    let display_name = name.unwrap_or_else(|| kind.fallback_name().to_owned());
                    let source = Source {
                        session,
                        _subscription: subscription,
                        tracker: SessionTracker::new(kind),
                        display_name,
                    };
                    self.sources.insert(aumid, source);
                }
            }
        }
        self.sources.retain(|aumid, _| {
            let keep = seen.contains(aumid);
            if !keep {
                log(&format!("source gone: {aumid}"));
            }
            keep
        });
    }

    fn next_wake_ms(&self, now: i64) -> i64 {
        self.sources
            .values()
            .filter_map(|s| s.tracker.deadline_ms())
            .fold(now + TICK_MS, i64::min)
    }

    fn tick(&mut self, now: i64) {
        // Any change on the active source is sent to the frontend; only the
        // notable ones are logged (players re-confirm the position often,
        // Spotify every ~4.5 s even while paused: that's an "Anchored").
        let mut active_changed = false;
        let mut notable = false;
        for (aumid, source) in &mut self.sources {
            let update = source.tracker.update(&gsmtc::read(&source.session, now));
            if self.active.as_deref() != Some(aumid.as_str()) {
                continue;
            }
            if update.track_settled || update.clock != ClockEvent::None {
                active_changed = true;
            }
            if !matches!(update.clock, ClockEvent::None | ClockEvent::Anchored) {
                notable = true;
                log(&format!("clock: {:?}", update.clock));
            }
            notable |= update.track_settled;
        }

        let candidates: Vec<Candidate> = self
            .sources
            .iter()
            .map(|(id, s)| Candidate {
                id: id.clone(),
                kind: s.tracker.kind(),
                playing: s.tracker.is_playing(),
                playing_since_ms: s.tracker.playing_since_ms(),
            })
            .collect();
        let active = picker::pick(&candidates, self.pinned.as_deref(), self.active.as_deref())
            .map(|c| c.id.clone());
        if active != self.active {
            log(&format!("active source: {active:?}"));
            self.active = active;
            active_changed = true;
            notable = true;
        }

        let mut state = self.build_state(now);
        self.follow_cover(state.track.as_ref());
        state.album = self.album.clone();
        let resend = std::mem::take(&mut self.resend_all);

        if resend || state.track != self.sent.track {
            match &state.track {
                Some(t) => log(&format!(
                    "track: {:?} \"{}\" / \"{}\" ({:?}, {:?} ms, key {})",
                    t.source_kind, t.title, t.artist, t.category, t.duration_ms, t.track_key
                )),
                None => log("track: none"),
            }
            self.emit(TRACK_CHANGED, &state.track);
            (self.on_track)(state.track.clone());
        }

        if resend || state.album != self.sent.album {
            self.emit(ALBUM_ART, &state.album);
        }

        let shape_changed = match (&state.playback, &self.sent.playback) {
            (Some(a), Some(b)) => !a.same_shape(b),
            (a, b) => a.is_some() != b.is_some(),
        };
        let moving = state.playback.as_ref().is_some_and(|p| p.rate > 0.0);
        let heartbeat = moving && now >= self.next_heartbeat_ms;
        if resend || active_changed || shape_changed || heartbeat {
            if (resend || notable || shape_changed)
                && let Some(p) = &state.playback
            {
                log(&format!(
                    "playback: {} ms, playing {}, rate {}, {:?}{}",
                    p.position_ms.round(),
                    p.is_playing,
                    p.rate,
                    p.quality,
                    if p.stalled { ", STALLED" } else { "" }
                ));
            }
            self.emit(PLAYBACK_STATE, &state.playback);
            self.next_heartbeat_ms = now + TICK_MS;
        }

        if resend || state.sources != self.sent.sources {
            self.emit(SOURCES_LIST, &state.sources);
        }

        if let Ok(mut shared) = self.shared.write() {
            *shared = state.clone();
        }
        self.sent = state;
    }

    fn build_state(&self, now: i64) -> MediaState {
        let active = self
            .active
            .as_ref()
            .and_then(|id| self.sources.get(id).map(|s| (id, s)));

        let track = active.and_then(|(id, s)| {
            s.tracker.track().map(|t| TrackInfo {
                track_key: t.key.clone(),
                title: t.identity.title.clone(),
                artist: t.identity.artist.clone(),
                album: (!t.album.is_empty()).then(|| t.album.clone()),
                duration_ms: t.clock.duration_ms(),
                source_app_id: id.clone(),
                source_kind: s.tracker.kind(),
                category: t.category,
            })
        });

        let playback = active.map(|(_, s)| match s.tracker.track() {
            Some(t) => PlaybackState {
                track_key: Some(t.key.clone()),
                position_ms: t.clock.position_at(now),
                sampled_at_unix_ms: now,
                is_playing: t.clock.is_playing(),
                rate: t.clock.effective_rate(),
                quality: t.clock.quality(now),
                stalled: t.clock.is_stalled(),
                last_snapshot_unix_ms: t.clock.last_snapshot_ms(),
            },
            None => PlaybackState {
                track_key: None,
                position_ms: 0.0,
                sampled_at_unix_ms: now,
                is_playing: s.tracker.is_playing(),
                rate: 0.0,
                quality: SyncQuality::Estimated,
                stalled: false,
                last_snapshot_unix_ms: None,
            },
        });

        let mut sources: Vec<SourceInfo> = self
            .sources
            .iter()
            .map(|(id, s)| SourceInfo {
                source_app_id: id.clone(),
                kind: s.tracker.kind(),
                display_name: s.display_name.clone(),
                status: match (s.tracker.track(), s.tracker.is_playing()) {
                    (None, _) => SourceStatus::Idle,
                    (Some(_), true) => SourceStatus::Playing,
                    (Some(_), false) => SourceStatus::Paused,
                },
                is_active: self.active.as_ref() == Some(id),
                is_pinned: self.pinned.as_ref() == Some(id),
            })
            .collect();
        // Stable order for the UI: Spotify first, then YouTube Music.
        sources.sort_by_key(|s| (s.kind != SourceKind::Spotify, s.source_app_id.clone()));

        MediaState {
            track,
            playback,
            sources,
            album: None, // filled in by `tick`
        }
    }

    fn emit<T: Serialize + Clone>(&self, event: &str, payload: &T) {
        if let Err(error) = self.app.emit(event, payload.clone()) {
            log(&format!("emit {event} failed: {error}"));
        }
    }
}

fn unix_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Debug builds print what the media thread does (handy with `tauri dev`).
fn log(message: &str) {
    if cfg!(debug_assertions) {
        eprintln!("[media] {message}");
    }
}
