# Nocturne

Real-time, word-by-word synced lyrics for Spotify and the YouTube Music app on
Windows, rendered in animated styles over film-grain gradient backgrounds.

> **Status:** Phase 3 (rendering foundation). Nocturne follows Spotify and
> the installed YouTube Music app, finds time-synced lyrics on
> [LRCLIB](https://lrclib.net) and shows them word by word in the first
> style, Drift Wall, over an animated film-grain background. The other nine
> styles arrive in Phase 5. See [PROGRESS.md](PROGRESS.md) for the plan.

## Prerequisites

- Windows 10 (1809+) or Windows 11, x64
- [Node.js](https://nodejs.org/) 20+ (developed on 24)
- [Rust](https://rustup.rs/) stable, MSVC toolchain
- Visual Studio Build Tools with "Desktop development with C++" (MSVC + Windows SDK)
- WebView2 runtime (preinstalled on Windows 11)

## Run

```powershell
npm install
npm run tauri dev
```

## Using Nocturne

- Play a song in Spotify or the YouTube Music app: its words land one by one
  on the wall as they're sung. With nothing playing, demo lyrics loop.
- Lyrics come from LRCLIB and are cached, so replays are instant and work
  offline.
- **Out of sync?** Ctrl+Alt+← / → moves the lyrics 100 ms later / earlier;
  Ctrl+Alt+0 resets. The offset is saved per song.
- **Ctrl+Shift+L** opens the song as a list: click the line being sung right
  now to make it "now", or use −100 / +100. ⟳ looks the song up again,
  skipping the cache.
- **No lyrics, or the wrong ones?** Drop an `.lrc` file onto the window: it's
  saved as that song's lyrics and always wins.
- **Ctrl+Shift+H** toggles the Debug HUD (open by default in dev builds).

Your data lives in `%APPDATA%\Nocturne\`: `nocturne.db` (cache and
offsets) and `lyrics\` (your dropped files).

## Checks

```powershell
npm run typecheck
npm run lint
npm run format:check
npm test
cd src-tauri; cargo clippy --all-targets -- -D warnings; cargo test
```

## Dev tools

**Simulator (Ctrl+Shift+D, dev builds):** plays the test lyrics in
`fixtures/` without music. Play, pause, scrub, change speed, switch style,
compare exact and estimated word timing, and jump to the intro, a long
break, unsynced text, no lyrics or paused. It plays
`fixtures/parsed/*.json`, the real parser's output, which a test keeps up to
date. After an intended parser change, regenerate them:

```powershell
cd src-tauri; $env:UPDATE_GOLDEN = "1"; cargo test --test fixtures_golden; Remove-Item Env:UPDATE_GOLDEN
```

**Performance:** dev builds print the frame rate and slow frames to the
`tauri dev` terminal every 5 s. `scripts/measure-cpu.ps1` measures the CPU
and memory of the app and its WebView2 processes, and
`scripts/capture-window.ps1` saves a screenshot of the window.

**Lyrics lookup:** runs the app's LRCLIB lookup for one song and prints every
request and the result, to see why a song's lyrics are missing:

```powershell
cd src-tauri; cargo run --bin lookup -- "Title" "Artist" --duration 214
```

**Media probe:** shows exactly what Windows reports about every media
session, to diagnose sync problems with a player:

```powershell
cd src-tauri; cargo run --bin probe
```

`--log FILE` also records everything as JSON lines, which
`python -I scripts/analyze_probe.py FILE` summarises. The first recording
and what it changed are in [docs/phase1-probe-report.md](docs/phase1-probe-report.md).

## Layout

| Path                    | What                                                        |
| ----------------------- | ----------------------------------------------------------- |
| `src/ui/`               | React chrome: stage host, title bar, HUD, lyrics panel      |
| `src/engine/`           | Director, WebGL background, scene contract, clock, frames   |
| `src/scenes/`           | The styles: Drift Wall, plus a stand-in for the rest        |
| `src/stage/`            | What the stage shows for each player / lyrics state         |
| `src/lyrics/`           | Word timing, lyrics state                                   |
| `src/media/`            | Media state from the backend                                |
| `src/theme/`            | Style palettes, text tokens, colour maths                   |
| `src/dev/`              | Simulator and frame-timing log (dev builds only)            |
| `src-tauri/src/media/`  | Now-playing detection: GSMTC, track settling, clock, picker |
| `src-tauri/src/lyrics/` | LRCLIB, title clean-up, LRC parser, cache, your .lrc files  |
| `src-tauri/src/bin/`    | The `probe` and `lookup` dev tools                          |
| `src-tauri/tests/`      | Probe replay test; golden files for the parser              |
| `fixtures/`             | Original test lyrics, and `parsed/` (the parser's output)   |
| `scripts/`              | Palette sampler, probe analysis, CPU and screenshot tools   |
| `docs/`                 | Reports (probe findings)                                    |
| `DESIGN_NOTES.md`       | Visual research and open questions                          |
| `DECISIONS.md`          | Decision log: what, why, alternatives                       |

## Credits

Lyrics are provided by [LRCLIB](https://lrclib.net), a free, open, community
lyrics database.
