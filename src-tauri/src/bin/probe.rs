//! GSMTC probe (PROMPT.md §4.3).
//!
//! Prints what Windows' "now playing" API (Global System Media Transport
//! Controls) reports for every media session, every 250 ms: app id, title,
//! artist, album, status, the timeline snapshot and the position interpolated
//! from it. It also counts the change events each app fires and lists windows
//! titled "YouTube Music". It exists to learn exactly what Spotify and the
//! browsers provide before the real service is built.
//!
//! Usage (from `src-tauri/`):
//!   cargo run --bin probe                        live view, redrawn in place
//!   cargo run --bin probe -- --plain             one line per session per sample
//!   cargo run --bin probe -- --log probe.jsonl   also append every sample and
//!                                                event to a JSON-lines file
//!   cargo run --bin probe -- --quiet --log probe.jsonl --seconds 300
//!   cargo run --bin probe -- --interval 500      sample every 500 ms

use std::collections::{HashMap, VecDeque};
use std::fs::OpenOptions;
use std::io::{self, BufWriter, IsTerminal, Write};
use std::path::PathBuf;
use std::sync::mpsc::{self, Sender};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use nocturne_lib::media::apps::display_name as app_display_name;
use nocturne_lib::media::winrt_time::{datetime_to_unix_ms, timespan_to_ms};
use serde_json::{Value, json};
use windows::Foundation::{TimeSpan, TypedEventHandler};
use windows::Media::Control::{
    CurrentSessionChangedEventArgs, GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionMediaProperties as MediaProps,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    GlobalSystemMediaTransportControlsSessionTimelineProperties as Timeline,
    MediaPropertiesChangedEventArgs, PlaybackInfoChangedEventArgs, SessionsChangedEventArgs,
    TimelinePropertiesChangedEventArgs,
};
use windows::Media::MediaPlaybackType;
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
use windows::Win32::System::Console::{
    CONSOLE_MODE, ENABLE_VIRTUAL_TERMINAL_PROCESSING, GetConsoleMode, GetStdHandle,
    STD_OUTPUT_HANDLE, SetConsoleMode,
};
use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
};
use windows::core::{BOOL, HSTRING, PWSTR};

type AnyResult<T> = Result<T, Box<dyn std::error::Error>>;

const RECENT_EVENTS: usize = 10;
const WINDOW_SCAN_EVERY: Duration = Duration::from_secs(1);

fn main() {
    let args = match Args::parse() {
        Ok(args) => args,
        Err(message) => {
            eprintln!("{message}\n\n{USAGE}");
            std::process::exit(2);
        }
    };
    if let Err(error) = run(&args) {
        eprintln!("probe failed: {error}");
        std::process::exit(1);
    }
}

const USAGE: &str = "usage: probe [--plain] [--quiet] [--log FILE] [--seconds N] [--interval MS]";

struct Args {
    plain: bool,
    quiet: bool,
    log: Option<PathBuf>,
    seconds: Option<u64>,
    interval_ms: u64,
}

impl Args {
    fn parse() -> Result<Self, String> {
        let mut args = Args {
            plain: false,
            quiet: false,
            log: None,
            seconds: None,
            interval_ms: 250,
        };
        let mut it = std::env::args().skip(1);
        while let Some(arg) = it.next() {
            let mut value = |name: &str| it.next().ok_or(format!("{name} needs a value"));
            match arg.as_str() {
                "--plain" => args.plain = true,
                "--quiet" => args.quiet = true,
                "--log" => args.log = Some(PathBuf::from(value("--log")?)),
                "--seconds" => {
                    args.seconds = Some(value("--seconds")?.parse().map_err(|_| "bad --seconds")?)
                }
                "--interval" => {
                    args.interval_ms = value("--interval")?.parse().map_err(|_| "bad --interval")?
                }
                "-h" | "--help" => return Err("GSMTC probe".into()),
                other => return Err(format!("unknown argument: {other}")),
            }
        }
        Ok(args)
    }
}

/// A change notification from a WinRT event handler (fired on a thread-pool thread).
struct Event {
    at_ms: i64,
    kind: &'static str,
    aumid: String,
}

/// Everything GSMTC reports for one session at one moment.
struct Sample {
    aumid: String,
    display_name: Option<String>,
    is_current: bool,
    title: String,
    artist: String,
    album: String,
    album_artist: String,
    subtitle: String,
    playback_type: &'static str,
    status: &'static str,
    rate: Option<f64>,
    start_ms: Option<i64>,
    end_ms: Option<i64>,
    min_seek_ms: Option<i64>,
    max_seek_ms: Option<i64>,
    position_ms: Option<i64>,
    last_updated_unix_ms: Option<i64>,
    snapshot_age_ms: Option<i64>,
    interpolated_ms: Option<i64>,
}

/// Per-session event subscriptions, kept so they can be removed again.
struct Watch {
    session: Session,
    media: i64,
    playback: i64,
    timeline: i64,
}

impl Watch {
    fn new(session: &Session, aumid: &str, tx: &Sender<Event>) -> windows::core::Result<Self> {
        let send = |kind: &'static str| {
            let tx = tx.clone();
            let aumid = aumid.to_owned();
            move || {
                let _ = tx.send(Event {
                    at_ms: unix_now_ms(),
                    kind,
                    aumid: aumid.clone(),
                });
            }
        };
        let on_media = send("media");
        let on_playback = send("playback");
        let on_timeline = send("timeline");
        Ok(Watch {
            session: session.clone(),
            media: session.MediaPropertiesChanged(&TypedEventHandler::<
                Session,
                MediaPropertiesChangedEventArgs,
            >::new(move |_, _| {
                on_media();
                Ok(())
            }))?,
            playback: session.PlaybackInfoChanged(&TypedEventHandler::<
                Session,
                PlaybackInfoChangedEventArgs,
            >::new(move |_, _| {
                on_playback();
                Ok(())
            }))?,
            timeline: session.TimelinePropertiesChanged(&TypedEventHandler::<
                Session,
                TimelinePropertiesChangedEventArgs,
            >::new(move |_, _| {
                on_timeline();
                Ok(())
            }))?,
        })
    }

    fn remove(&self) {
        let _ = self.session.RemoveMediaPropertiesChanged(self.media);
        let _ = self.session.RemovePlaybackInfoChanged(self.playback);
        let _ = self.session.RemoveTimelinePropertiesChanged(self.timeline);
    }
}

#[derive(Default)]
struct EventStat {
    count: u32,
    last_ms: Option<i64>,
}

#[derive(Clone, PartialEq)]
struct WindowInfo {
    process: String,
    title: String,
}

fn run(args: &Args) -> AnyResult<()> {
    // Multithreaded COM apartment: the WinRT media API works there, and the
    // shell lookup for app display names needs COM to be initialised.
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok()? };

    let live = !args.plain && !args.quiet && io::stdout().is_terminal();
    if live {
        enable_ansi();
    }
    let mut log = match &args.log {
        Some(path) => Some(BufWriter::new(
            OpenOptions::new().create(true).append(true).open(path)?,
        )),
        None => None,
    };

    let manager = Manager::RequestAsync()?.join()?;
    let (tx, rx) = mpsc::channel::<Event>();
    let manager_event = |kind: &'static str| {
        let tx = tx.clone();
        move || {
            let _ = tx.send(Event {
                at_ms: unix_now_ms(),
                kind,
                aumid: String::new(),
            });
        }
    };
    let on_sessions = manager_event("sessions-changed");
    let on_current = manager_event("current-changed");
    manager.SessionsChanged(
        &TypedEventHandler::<Manager, SessionsChangedEventArgs>::new(move |_, _| {
            on_sessions();
            Ok(())
        }),
    )?;
    manager.CurrentSessionChanged(
        &TypedEventHandler::<Manager, CurrentSessionChangedEventArgs>::new(move |_, _| {
            on_current();
            Ok(())
        }),
    )?;

    if !live && !args.quiet {
        println!(
            "GSMTC probe: sampling every {} ms. Ctrl+C to quit.",
            args.interval_ms
        );
    }
    if args.quiet {
        let target = args
            .log
            .as_ref()
            .map_or("nowhere (no --log)".into(), |p| p.display().to_string());
        let limit = args
            .seconds
            .map_or("until stopped".into(), |s| format!("for {s} s"));
        println!("GSMTC probe: recording to {target} {limit}.");
    }

    let started = Instant::now();
    let interval = Duration::from_millis(args.interval_ms.max(10));
    let mut next_tick = Instant::now();
    let mut watches: HashMap<String, Watch> = HashMap::new();
    let mut resubscribe = false;
    let mut stats: HashMap<(String, &'static str), EventStat> = HashMap::new();
    let mut recent: VecDeque<Event> = VecDeque::new();
    let mut names: HashMap<String, Option<String>> = HashMap::new();
    let mut ytm_windows: Vec<WindowInfo> = Vec::new();
    let mut last_window_scan: Option<Instant> = None;

    loop {
        if args
            .seconds
            .is_some_and(|limit| started.elapsed() >= Duration::from_secs(limit))
        {
            break;
        }
        let elapsed = started.elapsed().as_secs_f64();

        // 1. Change events since the last sample.
        for event in rx.try_iter() {
            if event.kind == "sessions-changed" {
                resubscribe = true;
            }
            let stat = stats.entry((event.aumid.clone(), event.kind)).or_default();
            stat.count += 1;
            stat.last_ms = Some(event.at_ms);
            if let Some(log) = log.as_mut() {
                write_json(
                    log,
                    &json!({"type": "event", "t": event.at_ms, "event": event.kind, "aumid": event.aumid}),
                )?;
            }
            if args.plain && !args.quiet {
                println!("t+{elapsed:8.3}  EVENT {:<16} {}", event.kind, event.aumid);
            }
            recent.push_front(event);
            recent.truncate(RECENT_EVENTS);
        }

        // 2. Current sessions, keeping one event subscription per app.
        let sessions = list_sessions(&manager);
        if resubscribe {
            // An app may have restarted with a new session object.
            for (_, watch) in watches.drain() {
                watch.remove();
            }
            resubscribe = false;
        }
        watches.retain(|aumid, watch| {
            let alive = sessions.iter().any(|(a, _)| a == aumid);
            if !alive {
                watch.remove();
            }
            alive
        });
        for (aumid, session) in &sessions {
            if !watches.contains_key(aumid)
                && let Ok(watch) = Watch::new(session, aumid, &tx)
            {
                watches.insert(aumid.clone(), watch);
            }
        }
        let current = manager
            .GetCurrentSession()
            .and_then(|s| s.SourceAppUserModelId())
            .map(|id| id.to_string())
            .ok();

        // 3. One sample per session.
        let now = unix_now_ms();
        let samples: Vec<Sample> = sessions
            .iter()
            .map(|(aumid, session)| {
                let name = names
                    .entry(aumid.clone())
                    .or_insert_with(|| app_display_name(aumid))
                    .clone();
                read_sample(
                    session,
                    aumid,
                    current.as_deref() == Some(aumid.as_str()),
                    name,
                    now,
                )
            })
            .collect();

        // 4. Windows titled "YouTube Music" (browser tabs, installed web apps).
        if last_window_scan.is_none_or(|t| t.elapsed() >= WINDOW_SCAN_EVERY) {
            let found = scan_youtube_music_windows();
            if found != ytm_windows
                && let Some(log) = log.as_mut()
            {
                let list: Vec<Value> = found
                    .iter()
                    .map(|w| json!({"process": w.process, "title": w.title}))
                    .collect();
                write_json(
                    log,
                    &json!({"type": "windows", "t": now, "youtubeMusic": list}),
                )?;
            }
            ytm_windows = found;
            last_window_scan = Some(Instant::now());
        }

        // 5. Output.
        if let Some(log) = log.as_mut() {
            for sample in &samples {
                write_json(log, &sample_json(sample, now))?;
            }
            log.flush()?;
        }
        if live {
            draw_live(elapsed, args, &samples, &stats, &recent, &ytm_windows);
        } else if args.plain && !args.quiet {
            if samples.is_empty() {
                println!("t+{elapsed:8.3}  (no media sessions)");
            }
            for sample in &samples {
                println!("t+{elapsed:8.3}  {}", plain_line(sample));
            }
        }

        // 6. Wait for the next tick without drifting.
        next_tick += interval;
        let now_instant = Instant::now();
        if next_tick > now_instant {
            std::thread::sleep(next_tick - now_instant);
        } else {
            next_tick = now_instant;
        }
    }

    for (_, watch) in watches.drain() {
        watch.remove();
    }
    if args.quiet {
        println!("GSMTC probe: done.");
    }
    Ok(())
}

fn list_sessions(manager: &Manager) -> Vec<(String, Session)> {
    let Ok(sessions) = manager.GetSessions() else {
        return Vec::new();
    };
    let count = sessions.Size().unwrap_or(0);
    (0..count)
        .filter_map(|i| sessions.GetAt(i).ok())
        .map(|session| {
            let aumid = session
                .SourceAppUserModelId()
                .map(|id| id.to_string())
                .unwrap_or_default();
            (aumid, session)
        })
        .collect()
}

fn read_sample(
    session: &Session,
    aumid: &str,
    is_current: bool,
    display_name: Option<String>,
    now_ms: i64,
) -> Sample {
    let props = session
        .TryGetMediaPropertiesAsync()
        .and_then(|op| op.join())
        .ok();
    let text = |field: fn(&MediaProps) -> windows::core::Result<HSTRING>| {
        props
            .as_ref()
            .and_then(|p| field(p).ok())
            .map(|s| s.to_string())
            .unwrap_or_default()
    };
    let playback_type = props
        .as_ref()
        .and_then(|p| p.PlaybackType().ok())
        .and_then(|t| t.Value().ok())
        .map_or("-", playback_type_name);

    let playback = session.GetPlaybackInfo().ok();
    let status = playback.as_ref().and_then(|p| p.PlaybackStatus().ok());
    let rate = playback
        .as_ref()
        .and_then(|p| p.PlaybackRate().ok())
        .and_then(|r| r.Value().ok());

    let timeline = session.GetTimelineProperties().ok();
    let span = |field: fn(&Timeline) -> windows::core::Result<TimeSpan>| {
        timeline
            .as_ref()
            .and_then(|t| field(t).ok())
            .map(timespan_to_ms)
    };
    let position_ms = span(Timeline::Position);
    let last_updated_unix_ms = timeline
        .as_ref()
        .and_then(|t| t.LastUpdatedTime().ok())
        .and_then(datetime_to_unix_ms);
    let playing = status == Some(Status::Playing);

    // PROMPT.md §4.2: pos + (now − LastUpdatedTime) × rate while playing.
    let interpolated_ms = position_ms.map(|pos| match (playing, last_updated_unix_ms) {
        (true, Some(updated)) => {
            pos + ((now_ms - updated) as f64 * rate.unwrap_or(1.0)).round() as i64
        }
        _ => pos,
    });

    Sample {
        aumid: aumid.to_owned(),
        display_name,
        is_current,
        title: text(MediaProps::Title),
        artist: text(MediaProps::Artist),
        album: text(MediaProps::AlbumTitle),
        album_artist: text(MediaProps::AlbumArtist),
        subtitle: text(MediaProps::Subtitle),
        playback_type,
        status: status.map_or("-", status_name),
        rate,
        start_ms: span(Timeline::StartTime),
        end_ms: span(Timeline::EndTime),
        min_seek_ms: span(Timeline::MinSeekTime),
        max_seek_ms: span(Timeline::MaxSeekTime),
        position_ms,
        last_updated_unix_ms,
        snapshot_age_ms: last_updated_unix_ms.map(|t| now_ms - t),
        interpolated_ms,
    }
}

fn status_name(status: Status) -> &'static str {
    match status {
        Status::Closed => "Closed",
        Status::Opened => "Opened",
        Status::Changing => "Changing",
        Status::Stopped => "Stopped",
        Status::Playing => "Playing",
        Status::Paused => "Paused",
        _ => "?",
    }
}

fn playback_type_name(kind: MediaPlaybackType) -> &'static str {
    match kind {
        MediaPlaybackType::Music => "Music",
        MediaPlaybackType::Video => "Video",
        MediaPlaybackType::Image => "Image",
        _ => "Unknown",
    }
}

/// Visible top-level windows whose title mentions YouTube Music. Other
/// window titles are never read beyond this check (they may be private).
fn scan_youtube_music_windows() -> Vec<WindowInfo> {
    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let list = unsafe { &mut *(lparam.0 as *mut Vec<HWND>) };
        list.push(hwnd);
        BOOL(1)
    }
    let mut handles: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(
            Some(collect),
            LPARAM(&mut handles as *mut Vec<HWND> as isize),
        );
    }
    let mut found = Vec::new();
    for hwnd in handles {
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() {
                continue;
            }
            let mut buffer = [0u16; 512];
            let len = GetWindowTextW(hwnd, &mut buffer);
            if len <= 0 {
                continue;
            }
            let title = String::from_utf16_lossy(&buffer[..len as usize]);
            if !title.to_lowercase().contains("youtube music") {
                continue;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let process = process_name(pid).unwrap_or_else(|| format!("pid {pid}"));
            found.push(WindowInfo { process, title });
        }
    }
    found.sort_by(|a, b| (&a.process, &a.title).cmp(&(&b.process, &b.title)));
    found
}

fn process_name(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; 1024];
        let mut len = buffer.len() as u32;
        let result = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(handle);
        result.ok()?;
        let path = String::from_utf16_lossy(&buffer[..len as usize]);
        path.rsplit('\\').next().map(str::to_owned)
    }
}

// ------------------------------------------------------------------ output

fn sample_json(s: &Sample, now_ms: i64) -> Value {
    json!({
        "type": "sample", "t": now_ms, "aumid": s.aumid, "displayName": s.display_name,
        "isCurrent": s.is_current, "title": s.title, "artist": s.artist, "album": s.album,
        "albumArtist": s.album_artist, "subtitle": s.subtitle, "playbackType": s.playback_type,
        "status": s.status, "rate": s.rate, "startMs": s.start_ms, "endMs": s.end_ms,
        "minSeekMs": s.min_seek_ms, "maxSeekMs": s.max_seek_ms, "positionMs": s.position_ms,
        "lastUpdatedUnixMs": s.last_updated_unix_ms, "snapshotAgeMs": s.snapshot_age_ms,
        "interpolatedMs": s.interpolated_ms,
    })
}

fn write_json(log: &mut impl Write, value: &Value) -> io::Result<()> {
    serde_json::to_writer(&mut *log, value)?;
    log.write_all(b"\n")
}

fn plain_line(s: &Sample) -> String {
    format!(
        "{}{} {} x{} | \"{}\" - {} - {} | pos {} upd {} | interp {} | start {} end {}",
        s.aumid,
        if s.is_current { " [current]" } else { "" },
        s.status,
        s.rate.map_or("-".into(), |r| format!("{r:.2}")),
        s.title,
        s.artist,
        s.album,
        fmt_opt_ms(s.position_ms),
        fmt_age(s.snapshot_age_ms),
        fmt_opt_ms(s.interpolated_ms),
        fmt_opt_ms(s.start_ms),
        fmt_opt_ms(s.end_ms),
    )
}

fn draw_live(
    elapsed: f64,
    args: &Args,
    samples: &[Sample],
    stats: &HashMap<(String, &'static str), EventStat>,
    recent: &VecDeque<Event>,
    ytm_windows: &[WindowInfo],
) {
    const DIM: &str = "\x1b[2m";
    const BOLD: &str = "\x1b[1m";
    const RESET: &str = "\x1b[0m";
    let now = unix_now_ms();
    let mut out = String::from("\x1b[H"); // cursor home; each line clears its own tail
    let mut line = |text: String| {
        out.push_str(&text);
        out.push_str("\x1b[K\n");
    };
    line(format!(
        "{BOLD}GSMTC probe{RESET}  t+{elapsed:.1}s  every {} ms  {} session(s)  {DIM}Ctrl+C to quit{RESET}",
        args.interval_ms,
        samples.len()
    ));
    line(String::new());
    if samples.is_empty() {
        line("No media sessions. Start playing something in Spotify or a browser.".into());
    }
    for s in samples {
        let name = s
            .display_name
            .as_deref()
            .map_or(String::new(), |n| format!("  \"{n}\""));
        let current = if s.is_current { "  [current]" } else { "" };
        line(format!("{BOLD}{}{RESET}{name}{current}", s.aumid));
        line(format!("  title    : {}", s.title));
        line(format!(
            "  artist   : {}   {DIM}album artist:{RESET} {}",
            s.artist, s.album_artist
        ));
        line(format!(
            "  album    : {}   {DIM}subtitle:{RESET} {}",
            s.album, s.subtitle
        ));
        line(format!(
            "  status   : {}   rate {}   type {}",
            s.status,
            s.rate.map_or("-".into(), |r| format!("{r:.2}")),
            s.playback_type
        ));
        line(format!(
            "  timeline : position {}  updated {}  start {}  end {}  seekable {}..{}",
            fmt_opt_ms(s.position_ms),
            fmt_age(s.snapshot_age_ms),
            fmt_opt_ms(s.start_ms),
            fmt_opt_ms(s.end_ms),
            fmt_opt_ms(s.min_seek_ms),
            fmt_opt_ms(s.max_seek_ms),
        ));
        line(format!(
            "  {BOLD}interpolated: {}{RESET}",
            fmt_opt_ms(s.interpolated_ms)
        ));
        let counts: Vec<String> = ["media", "playback", "timeline"]
            .iter()
            .map(|kind| match stats.get(&(s.aumid.clone(), *kind)) {
                Some(stat) => format!(
                    "{kind} x{} ({})",
                    stat.count,
                    fmt_age(stat.last_ms.map(|t| now - t))
                ),
                None => format!("{kind} x0"),
            })
            .collect();
        line(format!("  events   : {}", counts.join("   ")));
        line(String::new());
    }
    line(format!("{BOLD}Windows titled \"YouTube Music\"{RESET}"));
    if ytm_windows.is_empty() {
        line(format!("  {DIM}none{RESET}"));
    }
    for w in ytm_windows {
        line(format!("  {}: {}", w.process, w.title));
    }
    line(String::new());
    line(format!("{BOLD}Recent events{RESET}"));
    for e in recent {
        let who = if e.aumid.is_empty() {
            "(manager)"
        } else {
            e.aumid.as_str()
        };
        line(format!(
            "  {:>7} ago  {:<16} {who}",
            fmt_age_short(now - e.at_ms),
            e.kind
        ));
    }
    out.push_str("\x1b[J"); // clear anything left below from a longer frame
    print!("{out}");
    let _ = io::stdout().flush();
}

fn fmt_ms(ms: i64) -> String {
    let sign = if ms < 0 { "-" } else { "" };
    let ms = ms.unsigned_abs();
    format!(
        "{sign}{}:{:02}.{:03}",
        ms / 60_000,
        (ms / 1000) % 60,
        ms % 1000
    )
}

fn fmt_opt_ms(ms: Option<i64>) -> String {
    ms.map_or("-".into(), fmt_ms)
}

fn fmt_age(age_ms: Option<i64>) -> String {
    age_ms.map_or("never".into(), |a| format!("{} ago", fmt_age_short(a)))
}

fn fmt_age_short(age_ms: i64) -> String {
    format!("{:.2}s", age_ms as f64 / 1000.0)
}

fn unix_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Lets `\x1b[...` sequences redraw the console in place (older consoles need it).
fn enable_ansi() {
    unsafe {
        if let Ok(handle) = GetStdHandle(STD_OUTPUT_HANDLE) {
            let mut mode = CONSOLE_MODE(0);
            if GetConsoleMode(handle, &mut mode).is_ok() {
                let _ = SetConsoleMode(handle, mode | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
            }
        }
        print!("\x1b[2J");
    }
}
