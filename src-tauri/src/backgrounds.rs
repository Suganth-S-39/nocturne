//! Your own backgrounds (Screen ▸ Background ▸ Your own): images and looping
//! videos shown behind the lyrics.
//!
//! - Nocturne keeps its own copy of each in `%APPDATA%\Nocturne\backgrounds\`,
//!   so moving or deleting the original doesn't break it.
//! - Files come in through Windows' own file picker or by being dropped on
//!   the main window.
//! - The windows load them from a small built-in server,
//!   `http://background.localhost/<name>`, which hands videos over in pieces
//!   (HTTP byte ranges) so they stream and loop without loading whole. It
//!   serves only files in that folder, by plain file name.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

/// The built-in server's scheme: `http://background.localhost/<name>`.
pub const SCHEME: &str = "background";
/// Sent after files dropped on the window were added: [`Added`].
pub const ADDED: &str = "backgrounds://added";

const IMAGES: [&str; 7] = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"];
const VIDEOS: [&str; 5] = ["mp4", "m4v", "webm", "mov", "mkv"];
/// The most one answer to a ranged request carries: videos stream in pieces.
const CHUNK: u64 = 2 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Image,
    Video,
}

/// One of your backgrounds. Mirrored in `src/backgrounds/library.ts`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundFile {
    pub name: String,
    pub kind: Kind,
    pub bytes: u64,
}

/// What dropping files on the window added (or why it couldn't).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    pub names: Vec<String>,
    pub error: Option<String>,
}

/// The backgrounds folder (managed state).
pub struct Library {
    dir: PathBuf,
}

impl Library {
    pub fn new(dir: PathBuf) -> Self {
        Library { dir }
    }

    /// Your backgrounds, newest first.
    pub fn list(&self) -> Vec<BackgroundFile> {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        let mut files: Vec<_> = entries
            .filter_map(Result::ok)
            .filter_map(|entry| {
                let kind = kind_of(&entry.path())?;
                let meta = entry.metadata().ok()?;
                meta.is_file().then(|| {
                    let added = meta.modified().unwrap_or(UNIX_EPOCH);
                    let file = BackgroundFile {
                        name: entry.file_name().to_string_lossy().into_owned(),
                        kind,
                        bytes: meta.len(),
                    };
                    (added, file)
                })
            })
            .collect();
        files.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.name.cmp(&b.1.name)));
        files.into_iter().map(|(_, file)| file).collect()
    }

    /// Copies the images and videos among `paths` in (anything else is
    /// skipped) and returns the names they got here.
    pub fn add(&self, paths: &[PathBuf]) -> Result<Vec<String>, String> {
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let mut added = Vec::new();
        for path in paths.iter().filter(|p| kind_of(p).is_some()) {
            let name = free_name(path, |name| self.dir.join(name).exists())
                .ok_or_else(|| format!("No name left for {}", path.display()))?;
            fs::copy(path, self.dir.join(&name)).map_err(|e| {
                let file = path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default();
                format!("Couldn't copy {file}: {e}")
            })?;
            added.push(name);
        }
        Ok(added)
    }

    /// Deletes Nocturne's copy (the original stays where it was).
    pub fn remove(&self, name: &str) -> Result<(), String> {
        let path = self
            .path_of(name)
            .ok_or_else(|| format!("No background called {name}"))?;
        fs::remove_file(path).map_err(|e| e.to_string())
    }

    /// The background called `name`: a plain file name in the folder, an
    /// image or a video, that exists. Anything else (a path, "..") is refused.
    fn path_of(&self, name: &str) -> Option<PathBuf> {
        let plain = !name.is_empty()
            && !name.contains(['/', '\\', ':'])
            && name != "."
            && name != "..";
        let path = self.dir.join(name);
        (plain && kind_of(&path).is_some() && path.is_file()).then_some(path)
    }
}

/// Image or video, by extension; `None` for anything else.
pub fn kind_of(path: &Path) -> Option<Kind> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if IMAGES.contains(&ext.as_str()) {
        Some(Kind::Image)
    } else if VIDEOS.contains(&ext.as_str()) {
        Some(Kind::Video)
    } else {
        None
    }
}

/// The original's file name (extension lower-cased), numbered "(2)", "(3)"…
/// if the library already has one by that name.
fn free_name(original: &Path, taken: impl Fn(&str) -> bool) -> Option<String> {
    let stem = original.file_stem()?.to_string_lossy();
    let ext = original.extension()?.to_string_lossy().to_lowercase();
    (1..10_000)
        .map(|n| match n {
            1 => format!("{stem}.{ext}"),
            _ => format!("{stem} ({n}).{ext}"),
        })
        .find(|name| !taken(name))
}

// ---- The built-in server ------------------------------------------------

/// Answers a window's request for one of your backgrounds.
pub fn respond(library: &Library, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let path = percent_decode(request.uri().path().trim_start_matches('/'))
        .and_then(|name| library.path_of(&name));
    let Some(path) = path else {
        return status(StatusCode::NOT_FOUND);
    };
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok());
    serve(&path, range).unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR))
}

/// The whole file, or the asked-for piece of it (at most [`CHUNK`]).
fn serve(path: &Path, range: Option<&str>) -> std::io::Result<Response<Vec<u8>>> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let answer = Response::builder()
        .header(header::CONTENT_TYPE, mime_of(path))
        .header(header::ACCEPT_RANGES, "bytes");
    let Some(range) = range else {
        let mut body = Vec::with_capacity(size as usize);
        file.read_to_end(&mut body)?;
        return Ok(answer
            .status(StatusCode::OK)
            .header(header::CONTENT_LENGTH, body.len())
            .body(body)
            .unwrap_or_default());
    };
    let Some((start, end)) = parse_range(range, size) else {
        return Ok(answer
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{size}"))
            .body(Vec::new())
            .unwrap_or_default());
    };
    let end = end.min(start + CHUNK - 1);
    let mut body = vec![0; (end - start + 1) as usize];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut body)?;
    Ok(answer
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"))
        .header(header::CONTENT_LENGTH, body.len())
        .body(body)
        .unwrap_or_default())
}

/// "bytes=a-b", "bytes=a-" or "bytes=-n" (only the first range of a list)
/// as an inclusive byte range within a file of `size` bytes.
pub fn parse_range(header: &str, size: u64) -> Option<(u64, u64)> {
    let last = size.checked_sub(1)?;
    let spec = header.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (from, to) = spec.split_once('-')?;
    let (start, end) = match (from.trim(), to.trim()) {
        ("", n) => {
            let n: u64 = n.parse().ok()?;
            if n == 0 {
                return None;
            }
            (size.saturating_sub(n), last)
        }
        (from, "") => (from.parse().ok()?, last),
        (from, to) => (from.parse().ok()?, to.parse::<u64>().ok()?.min(last)),
    };
    (start <= end).then_some((start, end))
}

fn mime_of(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        // QuickTime files are usually H.264 MP4 inside, which plays as MP4.
        "mp4" | "m4v" | "mov" => "video/mp4",
        // Matroska with WebM's codecs plays as WebM.
        "webm" | "mkv" => "video/webm",
        _ => "application/octet-stream",
    }
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(code)
        .body(Vec::new())
        .unwrap_or_default()
}

/// "%20" etc. back to the characters; `None` if it isn't valid UTF-8.
fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

// ---- Adding: Windows' file picker, and files dropped on the window ------

/// Your backgrounds (for the Screen panel).
#[tauri::command]
pub fn backgrounds_list(library: State<'_, Library>) -> Vec<BackgroundFile> {
    library.list()
}

/// Opens Windows' file picker over the window that asked and adds what you
/// choose. Returns the names added (none if you cancel).
#[tauri::command]
pub async fn backgrounds_add(app: AppHandle, window: WebviewWindow) -> Result<Vec<String>, String> {
    // A window handle can't cross threads as such; its number can.
    let owner = window.hwnd().ok().map(|hwnd| hwnd.0 as isize);
    tauri::async_runtime::spawn_blocking(move || {
        let paths = picker::pick(owner);
        app.state::<Library>().add(&paths)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Deletes Nocturne's copy of a background.
#[tauri::command]
pub fn backgrounds_remove(library: State<'_, Library>, name: String) -> Result<(), String> {
    library.remove(&name)
}

/// Adds images and videos dropped on the window (copying can take a moment
/// for a long video, so off the window's thread), then tells the windows.
pub fn add_dropped(app: &AppHandle, paths: Vec<PathBuf>) {
    let app = app.clone();
    std::thread::spawn(move || {
        let added = match app.state::<Library>().add(&paths) {
            Ok(names) => Added { names, error: None },
            Err(error) => Added {
                names: Vec::new(),
                error: Some(error),
            },
        };
        let _ = app.emit(ADDED, added);
    });
}

/// Windows' own "Open" dialog (`IFileOpenDialog`), for images and videos.
mod picker {
    use std::path::PathBuf;

    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
        CoTaskMemFree, CoUninitialize,
    };
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{
        FOS_ALLOWMULTISELECT, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FileOpenDialog,
        IFileOpenDialog, SIGDN_FILESYSPATH,
    };
    use windows::core::{HSTRING, PCWSTR, w};

    use super::{IMAGES, VIDEOS};

    /// The files you chose; none if you cancelled (or the dialog failed).
    pub fn pick(owner: Option<isize>) -> Vec<PathBuf> {
        // SAFETY: COM is set up for this thread only (a single-threaded
        // apartment, as dialogs need) and taken down again before returning.
        unsafe {
            let initialised = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let paths = show(owner).unwrap_or_default();
            if initialised {
                CoUninitialize();
            }
            paths
        }
    }

    /// SAFETY: call with COM initialised on this thread.
    unsafe fn show(owner: Option<isize>) -> windows::core::Result<Vec<PathBuf>> {
        let patterns = |exts: &[&str]| {
            HSTRING::from(exts.iter().map(|e| format!("*.{e}")).collect::<Vec<_>>().join(";"))
        };
        let all = patterns(&[&IMAGES[..], &VIDEOS[..]].concat());
        let images = patterns(&IMAGES);
        let videos = patterns(&VIDEOS);
        let filters = [
            COMDLG_FILTERSPEC {
                pszName: w!("Images and videos"),
                pszSpec: PCWSTR(all.as_ptr()),
            },
            COMDLG_FILTERSPEC {
                pszName: w!("Images"),
                pszSpec: PCWSTR(images.as_ptr()),
            },
            COMDLG_FILTERSPEC {
                pszName: w!("Videos"),
                pszSpec: PCWSTR(videos.as_ptr()),
            },
        ];
        unsafe {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(
                dialog.GetOptions()? | FOS_ALLOWMULTISELECT | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM,
            )?;
            dialog.SetTitle(w!("Add backgrounds"))?;
            dialog.SetFileTypes(&filters)?;
            let owner = owner.map(|handle| HWND(handle as *mut core::ffi::c_void));
            if dialog.Show(owner).is_err() {
                return Ok(Vec::new()); // cancelled
            }
            let items = dialog.GetResults()?;
            let mut paths = Vec::new();
            for i in 0..items.GetCount()? {
                let name = items.GetItemAt(i)?.GetDisplayName(SIGDN_FILESYSPATH)?;
                if let Ok(path) = name.to_string() {
                    paths.push(PathBuf::from(path));
                }
                CoTaskMemFree(Some(name.0 as *const core::ffi::c_void));
            }
            Ok(paths)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_and_videos_by_extension() {
        assert_eq!(kind_of(Path::new("a/sky.JPG")), Some(Kind::Image));
        assert_eq!(kind_of(Path::new("loop.webm")), Some(Kind::Video));
        assert_eq!(kind_of(Path::new("clip.MOV")), Some(Kind::Video));
        assert_eq!(kind_of(Path::new("song.lrc")), None);
        assert_eq!(kind_of(Path::new("noext")), None);
    }

    #[test]
    fn byte_ranges() {
        assert_eq!(parse_range("bytes=0-", 1000), Some((0, 999)));
        assert_eq!(parse_range("bytes=100-199", 1000), Some((100, 199)));
        assert_eq!(parse_range("bytes=900-5000", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=0-99, 200-299", 1000), Some((0, 99)));
        assert_eq!(parse_range("bytes=1000-", 1000), None);
        assert_eq!(parse_range("bytes=500-100", 1000), None);
        assert_eq!(parse_range("bytes=-0", 1000), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
        assert_eq!(parse_range("items=0-1", 1000), None);
    }

    #[test]
    fn copies_get_free_names() {
        let taken = |name: &str| ["sky.jpg", "sky (2).jpg"].contains(&name);
        assert_eq!(free_name(Path::new("C:/pics/sky.JPG"), taken).as_deref(), Some("sky (3).jpg"));
        assert_eq!(free_name(Path::new("C:/pics/sea.png"), taken).as_deref(), Some("sea.png"));
    }

    #[test]
    fn names_are_decoded() {
        assert_eq!(percent_decode("my%20sky.jpg").as_deref(), Some("my sky.jpg"));
        assert_eq!(percent_decode("caf%C3%A9.png").as_deref(), Some("café.png"));
        assert_eq!(percent_decode("bad%ZZ.png"), None);
        assert_eq!(percent_decode("tail%2"), Some("tail%2".to_owned()));
    }

    #[test]
    fn only_plain_names_in_the_folder_are_served() {
        let dir = std::env::temp_dir().join(format!("nocturne-bg-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("ok.png"), b"png").unwrap();
        let library = Library::new(dir.clone());
        assert!(library.path_of("ok.png").is_some());
        assert!(library.path_of("../ok.png").is_none());
        assert!(library.path_of("C:\\Windows\\win.ini").is_none());
        assert!(library.path_of("missing.png").is_none());
        let request = Request::builder().uri("http://background.localhost/ok.png").body(Vec::new()).unwrap();
        let answer = respond(&library, &request);
        assert_eq!(answer.status(), StatusCode::OK);
        assert_eq!(answer.body(), b"png");
        let ranged = Request::builder()
            .uri("http://background.localhost/ok.png")
            .header(header::RANGE, "bytes=1-")
            .body(Vec::new())
            .unwrap();
        let answer = respond(&library, &ranged);
        assert_eq!(answer.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(answer.body(), b"ng");
        assert_eq!(answer.headers()[header::CONTENT_RANGE], "bytes 1-2/3");
        let _ = fs::remove_dir_all(dir);
    }
}
