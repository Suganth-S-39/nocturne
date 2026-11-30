//! The lyrics service: for each settled track, finds its lyrics and sends
//! them to the frontend as `lyrics://loaded`.
//!
//! Order of preference: your own .lrc file, then the cache, then LRCLIB (the
//! ladder). The work for a track runs as a task on Tauri's async runtime, so
//! a slow network never blocks anything, and it's cancelled when the track
//! changes. A generation number guards against a cancelled task's result
//! slipping out late. Complete answers are cached ("not found" for 24 h);
//! network failures never are. Also handles dropped .lrc files, per-song
//! sync offsets and re-fetching.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::async_runtime::{self, JoinHandle};
use tauri::{AppHandle, Emitter, Manager};

use super::cache::{Cache, CacheEntry};
use super::lrc;
use super::lrclib::{self, Outcome, TrackQuery};
use super::normalize;
use super::overrides::{self, Overrides};
use super::payload::{
    LYRICS_LOADED, LYRICS_NOTICE, LyricsNotice, LyricsPayload, LyricsSource, LyricsStatus,
    OffsetSource,
};
use crate::media::events::TrackInfo;
use crate::media::source::TrackCategory;

/// How long to wait for the player to report the length before asking
/// LRCLIB without it (its exact match needs the length).
const WAIT_FOR_DURATION: Duration = Duration::from_millis(2_500);
/// Offsets beyond this are surely a mistake.
const MAX_OFFSET_MS: i64 = 30_000;

/// Shared handle: kept in Tauri's state and given to the media thread.
#[derive(Clone)]
pub struct LyricsHandle {
    inner: Arc<Inner>,
}

struct Inner {
    app: AppHandle,
    cache: Cache,
    overrides: Overrides,
    api: lrclib::Client,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    track: Option<TrackInfo>,
    payload: Option<LyricsPayload>,
    task: Option<JoinHandle<()>>,
    generation: u64,
}

impl LyricsHandle {
    /// Opens the cache in `%APPDATA%\<product name>\` (in memory if that
    /// fails, so lyrics still work) and prepares the LRCLIB client.
    pub fn start(app: AppHandle) -> Result<LyricsHandle, String> {
        let name = app.package_info().name.clone();
        let version = app.package_info().version.to_string();
        let folder = app
            .path()
            .data_dir()
            .map_err(|e| e.to_string())?
            .join(&name);
        let cache = Cache::open(&folder.join("nocturne.db")).or_else(|error| {
            log(&format!("cache file unavailable ({error}); using memory"));
            Cache::open_in_memory()
        });
        let api =
            lrclib::Client::new(&lrclib::user_agent(&name, &version)).map_err(|e| e.to_string())?;
        Ok(LyricsHandle {
            inner: Arc::new(Inner {
                app,
                cache: cache.map_err(|e| e.to_string())?,
                overrides: Overrides::new(folder.join("lyrics")),
                api,
                state: Mutex::new(State::default()),
            }),
        })
    }

    /// From the media thread, whenever the active track or its details
    /// change. Starts a lookup for a new track; for the same track, restarts
    /// only when the length has just arrived (better matching) or its
    /// category changed.
    pub fn on_track(&self, track: Option<TrackInfo>) {
        let mut state = self.inner.lock();
        let Some(track) = track else {
            cancel(&mut state);
            state.generation += 1;
            state.track = None;
            state.payload = None;
            return;
        };
        let restart = match &state.track {
            Some(old) if old.track_key == track.track_key => {
                let length_arrived = old.duration_ms.is_none() && track.duration_ms.is_some();
                let loading = state
                    .payload
                    .as_ref()
                    .is_some_and(|p| p.status == LyricsStatus::Loading);
                (length_arrived && loading) || old.category != track.category
            }
            _ => true,
        };
        state.track = Some(track.clone());
        if restart {
            self.spawn(&mut state, track, false);
        }
    }

    /// The latest payload, so a freshly loaded window can catch up.
    pub fn current(&self) -> Option<LyricsPayload> {
        self.inner.lock().payload.clone()
    }

    /// Looks the current track up again, skipping the cache (Resync).
    pub fn refetch(&self) {
        let mut state = self.inner.lock();
        if let Some(track) = state.track.clone() {
            self.spawn(&mut state, track, true);
        }
    }

    /// Saves a song's sync offset (+ = lyrics earlier); `auto` when auto-sync
    /// set it rather than you.
    pub fn set_offset(&self, lyrics_key: &str, offset_ms: i64, auto: bool) {
        let offset = offset_ms.clamp(-MAX_OFFSET_MS, MAX_OFFSET_MS);
        if let Err(error) = self.inner.cache.set_offset(lyrics_key, offset, auto) {
            log(&format!("couldn't save offset: {error}"));
        }
        let mut state = self.inner.lock();
        if let Some(payload) = state
            .payload
            .as_mut()
            .filter(|p| p.lyrics_key == lyrics_key)
        {
            payload.offset_ms = offset;
            payload.offset_source = Some(if auto {
                OffsetSource::Auto
            } else {
                OffsetSource::Manual
            });
        }
    }

    /// Files dropped onto the window: the first .lrc becomes the lyrics of
    /// the song that's playing.
    pub fn import_files(&self, paths: &[PathBuf]) {
        let lrc_file = paths
            .iter()
            .find(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("lrc")));
        let result = match lrc_file {
            Some(path) => self.import(path),
            None => Err("Drop an .lrc file to use it as this song's lyrics.".to_owned()),
        };
        let (message, is_error) = match result {
            Ok(message) => (message, false),
            Err(message) => (message, true),
        };
        log(&format!("import: {message}"));
        let _ = self
            .inner
            .app
            .emit(LYRICS_NOTICE, LyricsNotice { message, is_error });
    }

    fn import(&self, path: &Path) -> Result<String, String> {
        let track = self
            .inner
            .lock()
            .track
            .clone()
            .ok_or("Play a song first, then drop its .lrc file.")?;
        let text = overrides::read_lyrics_file(path)?;
        if !lrc::is_synced(&lrc::parse(&text)) && lrc::plain_text(&text).is_empty() {
            return Err("That file has no lyrics in it.".into());
        }
        let key = normalize::lyrics_key(&track.title, &track.artist);
        self.inner
            .overrides
            .save(&key, &text)
            .map_err(|e| format!("Couldn't save the lyrics: {e}"))?;
        let mut state = self.inner.lock();
        self.spawn(&mut state, track.clone(), false);
        Ok(format!("Saved as the lyrics for \"{}\".", track.title))
    }

    fn spawn(&self, state: &mut State, track: TrackInfo, bypass_cache: bool) {
        cancel(state);
        state.generation += 1;
        let generation = state.generation;
        let inner = self.inner.clone();
        state.task = Some(async_runtime::spawn(async move {
            resolve(inner, track, generation, bypass_cache).await;
        }));
    }
}

fn cancel(state: &mut State) {
    if let Some(task) = state.task.take() {
        task.abort();
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Sends a result, unless a newer track has taken over meanwhile. Emits
    /// under the lock so events leave in the order they were decided.
    fn publish(&self, generation: u64, mut payload: LyricsPayload) {
        let mut state = self.lock();
        if state.generation != generation {
            return;
        }
        payload.offset_source = self
            .cache
            .offset_source(&payload.lyrics_key)
            .unwrap_or(None);
        log(&format!(
            "{:?}{} for track {}",
            payload.status,
            payload
                .source
                .map(|s| format!(" from {s:?}"))
                .unwrap_or_default(),
            payload.track_key
        ));
        state.payload = Some(payload.clone());
        let _ = self.app.emit(LYRICS_LOADED, payload);
    }
}

async fn resolve(inner: Arc<Inner>, track: TrackInfo, generation: u64, bypass_cache: bool) {
    let key = normalize::lyrics_key(&track.title, &track.artist);
    let offset = inner.cache.offset(&key).unwrap_or(0);
    let status = |s| LyricsPayload::status(&track.track_key, &key, s, offset);

    // Ads and half-loaded metadata: nothing to look up.
    if track.category != TrackCategory::Music {
        inner.publish(generation, status(LyricsStatus::Skipped));
        return;
    }
    inner.publish(generation, status(LyricsStatus::Loading));

    // 1. Your own file.
    if let Some(text) = inner.overrides.load(&key) {
        let payload =
            LyricsPayload::from_text(&track.track_key, &key, &text, LyricsSource::Local, offset);
        inner.publish(generation, payload);
        return;
    }

    // 2. The cache.
    if !bypass_cache {
        match inner.cache.get(&key, track.duration_ms, now_ms()) {
            Ok(Some(entry)) => {
                let payload = payload_from_entry(&track, &key, &entry, offset);
                inner.publish(generation, payload.with_source(LyricsSource::Cache));
                return;
            }
            Ok(None) => {}
            Err(error) => log(&format!("cache read failed: {error}")),
        }
    }

    // 3. LRCLIB. Give the player a moment to report the length first.
    if track.duration_ms.is_none() {
        tokio::time::sleep(WAIT_FOR_DURATION).await;
    }
    let query = TrackQuery {
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: track.album.clone(),
        duration_ms: track.duration_ms,
    };
    let mut trace = Vec::new();
    let result = lrclib::find(&inner.api, &query, &mut trace).await;
    for line in &trace {
        log(&format!("  {line}"));
    }
    match result {
        Ok(lookup) => {
            let entry = entry_from_outcome(&key, &track, &lookup.outcome);
            if lookup.complete
                && let Err(error) = inner.cache.put(&entry)
            {
                log(&format!("cache write failed: {error}"));
            }
            let payload = payload_from_entry(&track, &key, &entry, offset);
            inner.publish(generation, payload.with_source(LyricsSource::Lrclib));
        }
        Err(error) => {
            inner.publish(
                generation,
                status(LyricsStatus::Error).with_message(error.to_string()),
            );
        }
    }
}

fn payload_from_entry(
    track: &TrackInfo,
    key: &str,
    entry: &CacheEntry,
    offset: i64,
) -> LyricsPayload {
    let mut payload = if entry.instrumental {
        LyricsPayload::status(&track.track_key, key, LyricsStatus::Instrumental, offset)
    } else if let Some(text) = entry
        .synced_lrc
        .as_ref()
        .or(entry.plain.as_ref())
        .filter(|_| entry.found)
    {
        LyricsPayload::from_text(&track.track_key, key, text, LyricsSource::Cache, offset)
    } else {
        LyricsPayload::status(&track.track_key, key, LyricsStatus::NotFound, offset)
    };
    payload.lrclib_id = entry.lrclib_id;
    payload
}

fn entry_from_outcome(key: &str, track: &TrackInfo, outcome: &Outcome) -> CacheEntry {
    let record = match outcome {
        Outcome::Synced(r) | Outcome::Plain(r) | Outcome::Instrumental(r) => Some(r),
        Outcome::NotFound => None,
    };
    // Store the player's length; LRCLIB's if the player gave none.
    let duration_ms = track
        .duration_ms
        .or_else(|| {
            record
                .and_then(|r| r.duration)
                .map(|d| (d * 1_000.0).round() as i64)
        })
        .unwrap_or(0);
    CacheEntry {
        lyrics_key: key.to_owned(),
        duration_ms,
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: track.album.clone(),
        lrclib_id: record.map(|r| r.id),
        synced_lrc: match outcome {
            Outcome::Synced(r) => r.synced_lyrics.clone(),
            _ => None,
        },
        plain: record.and_then(|r| r.plain_lyrics.clone()),
        instrumental: matches!(outcome, Outcome::Instrumental(_)),
        found: record.is_some(),
        fetched_at_ms: now_ms(),
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Debug builds print what the lyrics service does (handy with `tauri dev`).
fn log(message: &str) {
    if cfg!(debug_assertions) {
        eprintln!("[lyrics] {message}");
    }
}
