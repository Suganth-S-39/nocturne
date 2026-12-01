# Nocturne

Real-time, word-by-word synced lyrics for Spotify and the YouTube Music app on
Windows, rendered in animated styles over film-grain gradient backgrounds.

> **Status:** Phase 7 (album colours). Nocturne follows Spotify and the
> installed YouTube Music app, finds time-synced lyrics on
> [LRCLIB](https://lrclib.net), keeps them in sync by listening, and shows
> them word by word over an animated film-grain background, with a top bar
> of settings that are remembered and a style gallery. All ten styles are
> built: Drift Wall, Lens, Glyph, Lens Glyph, Terminal, Terminal Glyph,
> Branches, Constellation, Web and Thread. See [PROGRESS.md](PROGRESS.md)
> for the plan.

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
- **Top bar:** Size, Font, Screen and Colors open their panels. On the right
  are your music apps (click one to pin it or open it), Lock (stops the
  window moving or resizing) and Resync (re-reads the player and looks the
  lyrics up again). The bar fades after a few seconds without the mouse
  moving.
- **Album colors** (Colors panel): the background and lyrics take their
  colours from the cover of the song that's playing, kept readable. For the
  cover itself, blurred behind the lyrics, pick Screen ▸ Background ▸ Album
  art.
- **Your own background:** Screen ▸ Background ▸ Your own shows your own
  pictures or looping videos behind the lyrics. Add them there or drop them
  on the window; Darken keeps the lyrics readable.
- **Gallery:** press **G** or scroll down to browse the styles. Arrows, dots
  or a card preview one, and "Use style" switches to it. Esc goes back.
- **Auto-sync** listens to the music on your PC (nothing is recorded or
  sent) and lines the lyrics up with the singing by itself, then keeps
  following the song. Anything you set yourself wins. It can be switched off
  in the Screen panel.
- **Out of sync?** Ctrl+Alt+← / → moves the lyrics 100 ms later / earlier;
  Ctrl+Alt+0 resets. The Screen panel has a slider for it too. The offset is
  saved per song.
- **Floating window:** Screen ▸ Show lyrics in ▸ Floating (or the gallery's
  pop-out button) floats the lyrics over everything, out of the taskbar, on
  a soft card or with no background at all (Clear). Drag it anywhere, resize
  it by its edges, or use Strip for a wide band along the bottom of the
  screen. Lock makes it click-through; Ctrl+Alt+K or the tray unlocks it.
- **Tray icon:** click it to show or hide the lyrics; right-click for the
  style, where lyrics show, Lock, Resync, Settings, Start with Windows and
  Quit. The close button hides Nocturne to the tray (Screen ▸ Close to the
  tray turns that off).
- **Hotkeys that work from any app:** Ctrl+Alt+L shows or hides, Ctrl+Alt+K
  locks, Ctrl+Alt+] / [ change the style, plus the sync keys above. Change
  them in Screen ▸ Shortcuts; keys another app already holds are pointed out.
- **Full screen** goes to the monitor you pick in the Screen panel (Esc
  leaves it). Animation pauses while Nocturne is minimized, hidden or
  completely covered.
- **Ctrl+Shift+L** opens the song as a list: click the line being sung right
  now to make it "now".
- **No lyrics, or the wrong ones?** Drop an `.lrc` file onto the window: it's
  saved as that song's lyrics and always wins.
- **Ctrl+Shift+H** toggles the Debug HUD (open by default in dev builds).

Your data lives in `%APPDATA%\Nocturne\`: `nocturne.db` (cache and
offsets), `lyrics\` (your dropped files), `settings.json`, `window.json` and
`overlay.json` (where the floating window was on each monitor).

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

| Path                           | What                                                                        |
| ------------------------------ | --------------------------------------------------------------------------- |
| `src/ui/`                      | React UI: stage host, top bar and panels, gallery, HUD                      |
| `src/settings/`                | Your saved settings (defaults, checks, the settings file)                   |
| `src/engine/`                  | Director, WebGL background, scene contract, clock, frames                   |
| `src/scenes/`                  | The styles, one folder each, plus a stand-in for the rest                   |
| `src/glyph/`                   | Word → icon map, lookup and the icons (Phosphor)                            |
| `src/sync/`                    | Auto-sync: lines the lyrics up with what's heard                            |
| `src/shell/`, `src/overlay/`   | The main window's link to the tray and hotkeys; the floating window's page  |
| `src/stage/`                   | What the stage shows for each player / lyrics state                         |
| `src/lyrics/`                  | Word timing, lyrics state                                                   |
| `src/media/`                   | Media state from the backend                                                |
| `src/theme/`                   | Palettes, text tokens, album colours, fonts, colour and colour-picker maths |
| `src/assets/fonts/`            | Bundled fonts and their licences (SIL OFL)                                  |
| `src/dev/`                     | Simulator and frame-timing log (dev builds only)                            |
| `src-tauri/src/media/`         | Now-playing detection: GSMTC, track settling, clock, picker                 |
| `src-tauri/src/art/`           | Album covers: reading, colours picked from them, contrast safety            |
| `src-tauri/src/backgrounds.rs` | Your own backgrounds: the folder, the file picker, the built-in server      |
| `src-tauri/src/lyrics/`        | LRCLIB, title clean-up, LRC parser, cache, your .lrc files                  |
| `src-tauri/src/audio/`         | Listens to what's playing (in memory only) for auto-sync                    |
| `src-tauri/src/shell/`         | Floating window, tray, global hotkeys, start with Windows                   |
| `src-tauri/src/bin/`           | The `probe` and `lookup` dev tools                                          |
| `src-tauri/tests/`             | Probe replay test; golden files for the parser                              |
| `fixtures/`                    | Original test lyrics, and `parsed/` (the parser's output)                   |
| `scripts/`                     | Palette sampler, probe analysis, CPU and screenshot tools                   |
| `docs/`                        | Reports (probe findings)                                                    |
| `DESIGN_NOTES.md`              | Visual research and open questions                                          |
| `DECISIONS.md`                 | Decision log: what, why, alternatives                                       |

## Credits

Lyrics are provided by [LRCLIB](https://lrclib.net), a free, open, community
lyrics database.

Bundled fonts: Nunito, Mulish, Jost, Bodoni Moda and Cascadia Code, all under
the SIL Open Font License 1.1 (texts in `src/assets/fonts/licenses/`).

Word icons: [Phosphor Icons](https://phosphoricons.com) (MIT licence, text in
`src/glyph/PHOSPHOR-LICENSE`); the colour-emoji option uses Windows' own emoji
font.
