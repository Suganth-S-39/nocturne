# Nocturne

Real-time, word-by-word synced lyrics for Spotify and the YouTube Music app on
Windows, in ten animated styles over film-grain backgrounds.

![Nocturne playing its demo song in the Drift Wall style](docs/images/styles/drift-wall.jpg)

Nocturne follows what Spotify or the installed YouTube Music app is playing,
finds time-synced lyrics on [LRCLIB](https://lrclib.net), keeps them in step
with the singing by listening, and shows each word the moment it's sung.
Version 1.0.0. [PROGRESS.md](PROGRESS.md) tells how it was built, phase by
phase, and [DECISIONS.md](DECISIONS.md) why.

## The styles

|                                                                                                                                          |                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| ![Drift Wall](docs/images/styles/drift-wall.jpg) **Drift Wall:** words land one by one on a slowly swaying wall; the sung word is taped. | ![Lens](docs/images/styles/lens.jpg) **Lens:** three words under a magnifying lens; the sung word bulges through it.       |
| ![Glyph](docs/images/styles/glyph.jpg) **Glyph:** a short stack of words with icons; the sung word's icon glows behind them.             | ![Lens Glyph](docs/images/styles/lens-glyph.jpg) **Lens Glyph:** the lens, with Glyph's icons beside the words.            |
| ![Terminal](docs/images/styles/terminal.jpg) **Terminal:** each line typed out as code, with a blinking cursor.                          | ![Terminal Glyph](docs/images/styles/terminal-glyph.jpg) **Terminal Glyph:** Terminal with colour icons and comment lines. |
| ![Branches](docs/images/styles/branches.jpg) **Branches:** a wavy line draws itself and each word grows on a branch.                     | ![Constellation](docs/images/styles/constellation.jpg) **Constellation:** each word is a star, traced star by star.        |
| ![Web](docs/images/styles/web.jpg) **Web:** each line is spun as a web, and a small spider walks to the sung word.                       | ![Thread](docs/images/styles/thread.jpg) **Thread:** the song as a chat, one message bubble per line.                      |

The pictures show Nocturne's own demo song. They're stills rather than GIFs:
the film grain changes every frame, which would make each GIF several
megabytes.

## Install

Download `Nocturne_1.0.0_x64-setup.exe` (about 3.3 MB) from the
[latest release](https://github.com/Suganth-S-39/nocturne/releases/latest)
and run it, or build it yourself (below). It installs for your Windows user
only (`%LOCALAPPDATA%\Nocturne\`, with Start menu and desktop shortcuts), so
it needs no admin rights, and it fetches Microsoft's WebView2 runtime only if
Windows doesn't have it yet (Windows 11 always does). The installer isn't
code-signed, so SmartScreen may warn the first time: choose More info ▸ Run
anyway. The release notes give its SHA-256 fingerprint, to check the
download. Uninstall it from Settings ▸ Apps like any other app; your settings
and lyrics cache stay in `%APPDATA%\Nocturne\` unless you delete that folder.

## Build from source

You need:

- Windows 10 (1809+) or Windows 11, x64
- [Node.js](https://nodejs.org/) 20+ (developed on 24)
- [Rust](https://rustup.rs/) stable, MSVC toolchain
- Visual Studio Build Tools with "Desktop development with C++" (MSVC + Windows SDK)
- WebView2 runtime (preinstalled on Windows 11)

Run it in development:

```powershell
npm install
npm run tauri dev
```

Build the installer, which lands in
`src-tauri\target\release\bundle\nsis\` (the first build downloads the NSIS
installer tools):

```powershell
npm run tauri build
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
offsets), `lyrics\` (your dropped files), `backgrounds\` (your own
backgrounds), `settings.json`, `window.json` and `overlay.json` (where the
floating window was on each monitor).

## How sync works

1. **What's playing.** Windows' media controls (the ones behind the volume
   flyout) report each player's title, artist, length, position and whether
   it's playing. Nocturne follows the player you pinned, otherwise the one
   that started playing most recently. A track counts once its title and artist have
   held still for 400 ms, so skipping through songs doesn't trigger lookups.
2. **A steady clock.** Players report the position only now and then: the
   YouTube Music app can go 30 seconds without an update. In between,
   Nocturne counts forward on its own clock. When a report disagrees, a gap
   under 150 ms is eased away (the lyrics run at most 8 % faster or slower
   for a moment); a bigger one, such as a seek or a new track, is jumped to
   at once.
3. **Finding the lyrics.** Nocturne cleans the title ("Remastered 2011",
   "feat. …", "Official Video" and the like), asks LRCLIB for time-synced
   lyrics matching the title, artist, album and length, and keeps what it
   finds in a local database, so replays are instant and work offline. An
   `.lrc` file you drop on the window always wins.
4. **Timing each word.** Most LRC files time whole lines. Nocturne spreads a
   line's words over the time it's sung, weighted by their syllables, with a
   short pause after commas; files that time every word are used as they
   are. Words are split the way the browser splits text, so Japanese, Chinese
   and Thai lines break correctly.
5. **Lining up with the singing (auto-sync).** Volunteers time LRC files
   against one version of a song, so the version you play can be off by a
   second or more. While a song plays, Nocturne listens to what Windows is
   playing (in memory only: nothing is recorded, saved or sent), measures the
   voice band of the centre channel, where lead vocals sit, 100 times a
   second, and slides the lyrics' "someone is singing here" pattern over it
   to find the shift that fits best. Two confident readings that agree set
   the song's offset, and it keeps checking until the song ends. When it
   isn't sure, the file's timing stays, and an offset you set yourself
   always wins.
6. **Drawing.** Every frame, the style draws the lyrics for "now" in song
   time, plus a 120 ms head start so each word is readable the moment it's
   sung. A style is a function of the song's time, so pausing, seeking and
   switching styles show the right words at once.

## Architecture

```mermaid
flowchart TB
  subgraph win["Windows"]
    gsmtc["Media controls<br/>Spotify, YouTube Music"]
    loopback["Audio loopback"]
  end
  lrclib[("LRCLIB")]
  subgraph core["Rust core (src-tauri)"]
    media["media<br/>now playing, settling, clock snapshots"]
    lyrics["lyrics<br/>LRCLIB client, cache, LRC parser"]
    art["art<br/>cover colours"]
    audio["audio<br/>voice energy, in memory"]
    shell["shell<br/>tray, hotkeys, floating window"]
    bgs["backgrounds<br/>your pictures and videos"]
  end
  subgraph web["WebView2 (React, TypeScript)"]
    stores["media and lyrics stores"]
    clock["clock<br/>ease or jump"]
    timing["word timing"]
    sync["auto-sync"]
    director["director<br/>one frame loop"]
    scenes["ten styles"]
    gl["WebGL background"]
    ui["top bar, panels, gallery"]
  end
  gsmtc --> media
  media --> lyrics
  lyrics <--> lrclib
  media --> art
  media -- events --> stores
  lyrics -- timed lines --> stores
  art -- colours, cover --> director
  loopback --> audio
  audio -- voice energy --> sync
  stores --> clock
  stores --> timing
  clock --> director
  timing --> director
  sync -- offset --> director
  director --> scenes
  director --> gl
  bgs -- background.localhost --> director
  ui -- settings --> director
  shell -- tray and hotkeys --> ui
```

The Rust core does everything that touches Windows or the network; the web
side only draws. They talk through Tauri commands and events. Styles never
fetch anything: the director hands each one the lyrics and the time, and the
style places its words for that moment.

## Checks

```powershell
npm run typecheck
npm run lint
npm run format:check
npm test
cd src-tauri; cargo clippy --all-targets --all-features -- -D warnings; cargo test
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
cd src-tauri; cargo run --features devtools --bin lookup -- "Title" "Artist" --duration 214
```

**Media probe:** shows exactly what Windows reports about every media
session, to diagnose sync problems with a player:

```powershell
cd src-tauri; cargo run --features devtools --bin probe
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
| `src-tauri/icons/`             | The app icon in every size; `source/app-icon.svg` is the drawing            |
| `docs/`                        | Reports (probe findings) and `images/` (the README's pictures)              |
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

The app icon and the demo lyrics are original to Nocturne. Built with
[Tauri](https://tauri.app) and [React](https://react.dev).

## Licence

MIT: see [LICENSE](LICENSE).
