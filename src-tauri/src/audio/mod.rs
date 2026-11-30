//! Auto-sync's ears. While the frontend asks (one song at a time), a small
//! thread captures what Windows is playing (capture.rs), turns
//! it into 100 voice measures a second (features.rs), tags each with the song
//! position from the media thread's clock, and sends them to the frontend
//! (`audio://frames`), which lines them up with the lyrics
//! (src/sync/align.ts). The audio itself is never stored or sent anywhere.

pub mod capture;
pub mod features;
pub mod fft;

use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};

use crate::media::events::MediaState;
use capture::Capture;
use features::Analyzer;

pub const AUDIO_FRAMES: &str = "audio://frames";
/// Listening stops by itself after this long, whatever the frontend does
/// (auto-sync follows a whole song; this is only a safety net).
const MAX_LISTEN: Duration = Duration::from_secs(20 * 60);
/// How often captured audio is processed.
const POLL: Duration = Duration::from_millis(10);
/// Measures per event (a quarter of a second).
const BATCH: usize = 25;

/// One measure, at a song position (ms).
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Frame {
    pub pos: f64,
    pub mid: f32,
    pub side: f32,
    pub flux: f32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioFrames {
    pub track_key: String,
    pub frames: Vec<Frame>,
}

enum Cmd {
    Listen(String),
    Stop,
}

pub struct AudioHandle(Sender<Cmd>);

impl AudioHandle {
    pub fn start(app: AppHandle, media: Arc<RwLock<MediaState>>) -> Self {
        let (tx, rx) = channel::<Cmd>();
        let spawned = std::thread::Builder::new()
            .name("auto-sync-audio".into())
            .spawn(move || {
                // SAFETY: COM for this thread's lifetime.
                let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
                let mut listening: Option<(String, Instant)> = None;
                let mut capture: Option<Capture> = None;
                let mut analyzer: Option<Analyzer> = None;
                let mut retry_at = Instant::now();
                let mut features = Vec::new();
                let mut batch: Vec<Frame> = Vec::new();
                loop {
                    let command = if listening.is_some() {
                        rx.recv_timeout(POLL)
                    } else {
                        rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
                    };
                    match command {
                        Ok(Cmd::Listen(key)) => {
                            if listening.as_ref().map(|(k, _)| k) != Some(&key) {
                                listening = Some((key, Instant::now()));
                                batch.clear();
                            }
                        }
                        Ok(Cmd::Stop) => {
                            listening = None;
                            capture = None;
                            analyzer = None;
                            batch.clear();
                            continue;
                        }
                        Err(RecvTimeoutError::Timeout) => {}
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                    let Some((key, since)) = listening.clone() else {
                        continue;
                    };
                    if since.elapsed() > MAX_LISTEN {
                        listening = None;
                        capture = None;
                        analyzer = None;
                        continue;
                    }
                    if capture.is_none() && Instant::now() >= retry_at {
                        match Capture::open() {
                            Ok(opened) => {
                                analyzer = Some(Analyzer::new(opened.sample_rate));
                                capture = Some(opened);
                            }
                            Err(error) => {
                                eprintln!("[audio] can't listen to the output device: {error}");
                                retry_at = Instant::now() + Duration::from_secs(2);
                            }
                        }
                    }
                    let (Some(cap), Some(analyzer)) = (capture.as_mut(), analyzer.as_mut()) else {
                        continue;
                    };
                    if let Err(error) =
                        cap.read(|stereo, first| analyzer.push(stereo, first, &mut features))
                    {
                        // e.g. the default device changed: reopen on the next pass.
                        eprintln!("[audio] capture stopped ({error}); reopening");
                        capture = None;
                        continue;
                    }
                    for feature in features.drain(..) {
                        if let Some(pos) = song_position(&media, &key, feature.t) {
                            batch.push(Frame {
                                pos,
                                mid: feature.mid,
                                side: feature.side,
                                flux: feature.flux,
                            });
                        }
                    }
                    if batch.len() >= BATCH {
                        let frames = std::mem::take(&mut batch);
                        let _ = app.emit(
                            AUDIO_FRAMES,
                            AudioFrames {
                                track_key: key.clone(),
                                frames,
                            },
                        );
                    }
                }
            });
        if let Err(error) = spawned {
            eprintln!("[audio] auto-sync thread failed to start: {error}");
        }
        Self(tx)
    }
}

/// Where `track_key` was at `unix_ms`, if it was the one playing (and moving).
fn song_position(media: &RwLock<MediaState>, track_key: &str, unix_ms: f64) -> Option<f64> {
    let state = media.read().ok()?;
    let playback = state.playback.as_ref()?;
    if playback.track_key.as_deref() != Some(track_key) || playback.rate <= 0.0 || playback.stalled
    {
        return None;
    }
    Some(playback.position_ms + (unix_ms - playback.sampled_at_unix_ms as f64) * playback.rate)
}

/// Starts (or keeps) listening for the given track.
#[tauri::command]
pub fn audio_listen(audio: State<'_, AudioHandle>, track_key: String) {
    let _ = audio.0.send(Cmd::Listen(track_key));
}

#[tauri::command]
pub fn audio_stop(audio: State<'_, AudioHandle>) {
    let _ = audio.0.send(Cmd::Stop);
}
