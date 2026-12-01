//! Album covers (PROMPT.md §11.4, Phase 7). For the song that's playing this
//! reads the cover (`cover`), picks the stage's colours from it (`palette`)
//! and keeps a 64 px copy for the "Album art" background.
//!
//! A worker thread does the work, so a slow player never holds up the media
//! thread. Players often set the cover a moment after the title, so it tries
//! for a couple of seconds, then looks once more a little later (Spotify can
//! swap the cover in late). Each result goes back to the media thread, which
//! sends it to the windows as `palette://album` with the rest of its state.

mod cover;
pub mod palette;

use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use windows::Media::Control::GlobalSystemMediaTransportControlsSession as Session;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};

use crate::media::icon::encode_png;
use palette::Rgb8;

pub const ALBUM_ART: &str = "palette://album";

/// The cover copy kept for the "Album art" background, in pixels a side.
const ART_PX: usize = 64;
/// How many times to look for a cover, and how long to wait in between.
const ATTEMPTS: u32 = 5;
const RETRY: Duration = Duration::from_millis(400);
/// The extra look after a cover was found.
const SECOND_LOOK: Duration = Duration::from_millis(1_500);

/// What the cover gives the stage. Mirrored in `src/media/types.ts`.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumArt {
    pub track_key: String,
    /// `None`: the player gave no cover (or it couldn't be read), and the
    /// stage falls back to Dusk.
    pub colors: Option<AlbumColors>,
    /// The cover, 64 px square, as a PNG data URL.
    pub art_data_url: Option<String>,
    /// For the "Album art" background: dims the cover (in linear light) so
    /// the lyrics stay readable.
    pub art_dim: f32,
}

/// Background tones and the lyric colour, as `#RRGGBB`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AlbumColors {
    pub deep: String,
    pub base: String,
    pub mid: String,
    pub glow: String,
    pub text: String,
}

impl AlbumArt {
    fn missing(track_key: &str) -> Self {
        AlbumArt {
            track_key: track_key.to_owned(),
            colors: None,
            art_data_url: None,
            art_dim: 1.0,
        }
    }

    fn from_cover(track_key: &str, cover: &cover::Cover) -> Self {
        let pixels = palette::square(cover.width, cover.height, &cover.rgba, ART_PX);
        let Some(picked) = palette::pick(&pixels) else {
            return Self::missing(track_key);
        };
        let rgba: Vec<u8> = pixels.iter().flat_map(|p| [p[0], p[1], p[2], 255]).collect();
        let png = encode_png(ART_PX as u32, ART_PX as u32, &rgba);
        AlbumArt {
            track_key: track_key.to_owned(),
            colors: Some(AlbumColors {
                deep: hex(picked.deep),
                base: hex(picked.base),
                mid: hex(picked.mid),
                glow: hex(picked.glow),
                text: hex(picked.text),
            }),
            art_data_url: Some(format!("data:image/png;base64,{}", base64(&png))),
            art_dim: picked.art_dim,
        }
    }
}

/// Reads covers on its own thread; results arrive through `reply`.
pub struct ArtWorker {
    tx: Sender<Request>,
}

struct Request {
    track_key: String,
    session: Session,
}

impl ArtWorker {
    pub fn start(reply: impl Fn(AlbumArt) + Send + 'static) -> Self {
        let (tx, rx) = mpsc::channel();
        thread::Builder::new()
            .name("album-art".into())
            .spawn(move || run(&rx, &reply))
            .expect("failed to start the album art thread");
        ArtWorker { tx }
    }

    /// Looks up the cover of `track_key`, the session's current track. A
    /// newer request replaces one still in progress.
    pub fn request(&self, track_key: String, session: Session) {
        let _ = self.tx.send(Request { track_key, session });
    }
}

fn run(rx: &Receiver<Request>, reply: &dyn Fn(AlbumArt)) {
    // SAFETY: initialises COM for this thread only (multithreaded apartment),
    // which the media and imaging APIs need.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let mut next: Option<Request> = None;
    loop {
        let request = match next.take() {
            Some(request) => request,
            None => match rx.recv() {
                Ok(request) => request,
                Err(_) => return,
            },
        };
        let request = newest(request, rx);
        let key = request.track_key.as_str();

        let mut found = None;
        for attempt in 0..ATTEMPTS {
            if let Some(cover) = cover::read(&request.session) {
                found = Some(AlbumArt::from_cover(key, &cover));
                break;
            }
            if attempt + 1 == ATTEMPTS {
                break;
            }
            match rx.recv_timeout(RETRY) {
                Ok(newer) => {
                    next = Some(newer);
                    break;
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        if next.is_some() {
            continue; // a newer track came along
        }
        let Some(first) = found else {
            log(&format!("no cover for {key}"));
            reply(AlbumArt::missing(key));
            continue;
        };
        log(&describe(&first));
        reply(first.clone());

        match rx.recv_timeout(SECOND_LOOK) {
            Ok(newer) => next = Some(newer),
            Err(RecvTimeoutError::Timeout) => {
                if let Some(cover) = cover::read(&request.session) {
                    let again = AlbumArt::from_cover(key, &cover);
                    if again != first {
                        log(&format!("cover changed: {}", describe(&again)));
                        reply(again);
                    }
                }
            }
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}

fn newest(mut request: Request, rx: &Receiver<Request>) -> Request {
    while let Ok(newer) = rx.try_recv() {
        request = newer;
    }
    request
}

fn describe(art: &AlbumArt) -> String {
    match &art.colors {
        Some(c) => format!(
            "cover for {}: deep {} base {} mid {} glow {} text {}, art dimmed to {:.2}",
            art.track_key, c.deep, c.base, c.mid, c.glow, c.text, art.art_dim
        ),
        None => format!("cover for {}: none usable", art.track_key),
    }
}

fn hex(c: Rgb8) -> String {
    format!("#{:02X}{:02X}{:02X}", c[0], c[1], c[2])
}

/// Standard base64 with padding (RFC 4648), for the data URL.
fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = u32::from(chunk[0]) << 16
            | u32::from(chunk.get(1).copied().unwrap_or(0)) << 8
            | u32::from(chunk.get(2).copied().unwrap_or(0));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Debug builds print what the worker finds (handy with `tauri dev`).
fn log(message: &str) {
    if cfg!(debug_assertions) {
        eprintln!("[art] {message}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_the_standard_examples() {
        for (input, expected) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(input.as_bytes()), expected);
        }
    }

    #[test]
    fn a_cover_becomes_colours_and_a_64px_png() {
        let (w, h) = (128, 128);
        let rgba: Vec<u8> = (0..w * h).flat_map(|_| [40, 90, 160, 255]).collect();
        let art = AlbumArt::from_cover("key", &cover::Cover { width: w, height: h, rgba });
        assert_eq!(art.track_key, "key");
        let colors = art.colors.expect("colours");
        assert!(colors.base.starts_with('#') && colors.base.len() == 7);
        let url = art.art_data_url.expect("art");
        assert!(url.starts_with("data:image/png;base64,iVBORw0KGgo"));
        assert!(art.art_dim > 0.0 && art.art_dim <= 1.0);
    }

    #[test]
    fn an_unreadable_cover_means_dusk() {
        let art = AlbumArt::from_cover("key", &cover::Cover { width: 4, height: 4, rgba: vec![] });
        assert_eq!(art, AlbumArt::missing("key"));
    }
}
