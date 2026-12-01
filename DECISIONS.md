# Decisions

One entry per decision: what was decided, why, and what was rejected. Newest
at the bottom.

## Phase 0

### D-001 · Rust toolchain installed on D:, not C:

- **What:** rustup + stable `x86_64-pc-windows-msvc` toolchain (Rust 1.100.0),
  `minimal` profile plus `clippy` and `rustfmt`, in `D:\rust` (`RUSTUP_HOME`,
  `CARGO_HOME` set as user environment variables; `D:\rust\cargo\bin` on the
  user PATH). The installer's SHA-256 was checked against the value
  static.rust-lang.org publishes.
- **Why:** C: had 3.9 GB free; the toolchain plus the crate cache grows past
  that over time. Build output (`src-tauri/target`) lives in the project on D:
  anyway. Approved by you.
- **Rejected:** default location under the user profile on C: (disk too full);
  winget (less control over the install location).

### D-002 · npm as the package manager

- **Why:** it's already installed (npm 11, Node 24) and is all this project
  needs; one less tool to install.
- **Rejected:** pnpm / yarn / bun (not installed, no real benefit here).

### D-003 · Scaffold with the official template, then trim it

- **What:** `create-tauri-app` 4.7.5 (`react-ts`, Tauri 2) generated into a
  temp folder and moved into the project root (which already held `PROMPT.md`
  and `reference/`). Then the demo was removed: the `greet` command, the
  `opener` plugin and the template logos.
- **Why:** the template matches the current Tauri 2.12 config format and
  capability system, which avoids stale v1-style settings from memory. Unused
  code and plugins come back only when a phase needs them.
- **Rejected:** writing all config by hand; `tauri init` into a separate Vite
  app (more steps, same result).

### D-004 · TypeScript 6.0, not 7.0

- **What:** keep the template's `typescript ~6.0.3`.
- **Why:** TypeScript 7 (the new Go-native compiler) is out, but
  typescript-eslint 8.74 supports only `typescript < 6.1`, and ESLint is part
  of the quality bar (PROMPT.md §15).
- **Revisit:** when typescript-eslint supports TypeScript 7.

### D-005 · The app name lives in one place

- **What:** `productName` in `src-tauri/tauri.conf.json` is the single source.
  Rust titles the window from `app.package_info().name`; the frontend gets the
  name at build time through Vite's `define` (`src/meta.ts`). To make that
  possible, the main window's config entry has `"create": false`, and
  `lib.rs` builds it with `WebviewWindowBuilder::from_config(...)` plus the
  title.
- **Why:** PROMPT.md asks for a renameable name kept in one constant. All
  other window settings stay declarative in the config file.
- **Rejected:** separate constants in TS, Rust and JSON (they drift apart);
  building the whole window in Rust code (loses the readable config).
- **Note:** the bundle `identifier` is separate and should be decided early
  (open question 1 in DESIGN_NOTES.md), because the app's data folder is
  derived from it.

### D-006 · Frameless main window

- **What:** `decorations: false` + `shadow: true`, default 1280×800 centred,
  minimum 720×480, `backgroundColor: #0F1628` (Dusk deep). A custom title bar
  (`src/ui/TitleBar.tsx`) uses `data-tauri-drag-region` (double-click
  maximize is built in) plus `app-region: drag` so touch and pen can drag too.
  The capability grants exactly what the bar needs:
  `core:window:allow-start-dragging`, `-minimize`, `-toggle-maximize`,
  `-close` (on top of `core:default`, which already includes `is-maximized`).
- **Why:** per Tauri's config schema, `shadow: true` gives an undecorated
  window the system shadow and Windows 11 rounded corners. The background
  colour avoids a white flash before the page paints.
- **Trade-off:** on Windows 10 the same setting draws a 1 px light border
  (open question 8).
- **Rejected:** `transparent: true` + CSS-drawn rounded corners (heavier, loses
  the native shadow and snap behaviour; transparency is reserved for the
  overlay window in Phase 6).

### D-007 · Library crate is `rlib` only

- **What:** `crate-type = ["rlib"]` instead of the template's
  `["staticlib", "cdylib", "rlib"]`; the lib + thin `main.rs` split stays.
- **Why:** `staticlib`/`cdylib` exist for mobile builds, which a Windows-only
  app doesn't have, and they add link time to every build. The split stays so
  the Phase 1 `probe` binary and the tests can reuse the core modules.

### D-008 · ESLint + Prettier from day one; Vitest in Phase 2

- **What:** ESLint 10 flat config (`@eslint/js`, typescript-eslint,
  react-hooks, `eslint-config-prettier`) with `no-explicit-any` as an error;
  Prettier with a 100-column width. Scripts: `lint`, `format`,
  `format:check`, `typecheck`. `PROMPT.md` is excluded from formatting.
- **Why:** PROMPT.md §15 requires them; adding them before there's real code
  avoids a big reformatting commit later. Vitest arrives with the first
  tests (Phase 2).

### D-009 · CSP stays off until there is content to protect (replaced by D-079)

- **What:** `app.security.csp` stays `null` (template default) for now.
- **Why:** Phase 0 loads no remote content, and a CSP can only be verified
  properly once the real features exist (album thumbnails as data URLs, fonts,
  IPC). Tracked in PROGRESS.md for Phase 9 at the latest.

### D-010 · `reference/` is git-ignored

- **Why:** the screenshots belong to a commercial app; everything derived from
  them that contains image data (`reference/_analysis/`) lives inside the same
  ignored folder. Only measured hex values and positions enter the codebase.

### D-011 · How palettes are sampled

- **What:** `scripts/sample_palettes.py` (Pillow + NumPy). It averages 9×9
  patches to cancel grain, drops patches that contain text or icons (high local
  variance), near-white fills (labels, badges) and masked UI (chat bubbles), and
  ranks the rest by CIE L\*:
  - `deep` = darkest 1 %
  - `base` = 40th–60th percentile
  - `mid` = 75th–95th percentile within 40° of the base hue
  - `glow` = top 0.5 % by L\* + 0.6·chroma

  It also records where each tone sits (normalised x, y) to place gradient
  blobs.

- **Source:** the gallery cards (`175622`), not the full-size shots. The
  full-size shots are left-hand crops that miss the bright right side; the one
  uncropped shot matches its card almost exactly.
- **Why:** the card shows the full composition for all ten styles under
  identical conditions. Extremes (deep, glow) come from tight bands because
  gradient blobs peak at those colours.
- **Overrides:** four contrasting-accent glows keep the draft value; their
  visible samples are edge blends. Details in DESIGN_NOTES.md.
- **Rejected:** k-means clustering (on smooth gradients it just slices bands
  and doesn't map to roles); single-pixel picks (grain makes them random).

### D-012 · Tape label = translucent white + palette-tinted ink

- **What:** `highlightBg: rgba(255,255,255,0.72)`; label text colour =
  palette `base` at 30 % brightness (`labelInk()` in `src/theme/palettes.ts`).
- **Why:** solving "label = white·a + backdrop·(1−a)" in sRGB on three
  different palettes gives a ≈ 0.70–0.74 with near-identical per-channel
  values. That's a translucent white, not the opaque grey `#D6D2D8`. The text
  measured as backdrop-tinted near-black.
- **Rejected:** opaque grey label + neutral black text (looks pasted on).

### D-013 · Font stack

- **What:** UI `"Segoe UI Variable Text", "Segoe UI", system-ui`; lyrics
  default to the Display cut; script fallbacks `Nirmala UI`, `Yu Gothic UI`,
  `Malgun Gothic`, `Microsoft YaHei UI`; mono `Cascadia Code` (bundled later).
- **Why:** Segoe UI Variable is Windows 11-only and can't be redistributed,
  so Windows 10 falls back to Segoe UI. Chromium exposes the variable font
  under the `Text`/`Display`/`Small` family names, not plain "Segoe UI
  Variable".

### D-014 · Style ids

- **What:** camelCase ids in gallery order (`driftWall` … `thread`) in
  `src/scenes/ids.ts`; palettes are keyed by the same ids plus `dusk`.
- **Why:** one list drives the gallery, the scene registry and palettes, and
  TypeScript checks every palette exists (`Record<PaletteId, Palette>`).

## Phase 1

### D-015 · The sync rules follow what the probe measured

- **What:** the probe recording (`docs/phase1-probe-report.md`) changed the
  position model of PROMPT.md §4.2. You approved:
  - **A.** Count alone (local clock) only when a player gives no timeline at
    all, not after 3 s without updates.
  - **B.** "Playing" but not moving between snapshots is a stall: hold still.
  - **C.** A track counts once title + artist are stable for 400 ms (not
    250); the next track's timeline, which Spotify sends first, is ignored
    by the old track.
  - **E.** Missing title or artist → category `incomplete`, no lyrics lookup.
  - **F.** Tracks of 30 s or less → `ad`.
- **Why:** the YouTube Music app goes 30 s+ without an update and stays
  within ~15 ms, so the 3 s rule would have marked it "estimated" constantly.
  Spotify's stall and out-of-order track change were both seen in practice.
- **Kept from the spec:** seek threshold 1.5 s, 150 ms slew/snap, 8 % slew.

### D-016 · Supported sources: Spotify and the installed YouTube Music app

- **What (your decision):** only Spotify (desktop `Spotify.exe` or the
  Store app) and the installed YouTube Music app are followed. Browser tabs
  and other players are ignored, and the optional Phase 8 browser extension
  is dropped. Source kinds are `spotify | ytm`.
- **Why:** Windows reports a tab only as `Chrome` / `MSEdge`, and window
  titles can't reliably tell which site is playing. The installed app is
  recognised by its app id and the name Windows shows for it.
- **Rejected:** window-title detection (a search page matched; titles show
  only the active tab).

### D-017 · One media thread, pure logic around it

- **What:** a dedicated thread owns every GSMTC object. WinRT event handlers
  (Windows thread-pool threads) only post a message to it. It re-reads the
  sessions on events, settle deadlines and a 1 s tick, and emits what
  changed. The decisions live in pure modules with the time passed in:
  `source`, `settle`, `clock`, `picker`, combined per session by `tracker`.
- **Why:**
  - No locks around the sync logic.
  - Blocking WinRT calls never touch the UI thread.
  - Every rule is unit-tested, and `tests/probe_replay.rs` replays the
    anonymised probe recording through the same code the app runs.
- **Rejected:** an async runtime (no benefit for two sessions, and the WinRT
  calls block anyway); acting directly inside event handlers (races between
  thread-pool threads).

### D-018 · Provisional track key

- **What:** SHA-1 of the lower-cased `title|artist` (first 8 bytes, hex)
  until Phase 2's normaliser defines the real key. The duration is left out.
- **Why:** players refine the duration a few seconds into a track (probe
  finding D), which would change a duration-based key mid-song. Phase 2
  decides how §5.2's `round(duration_s / 2)` copes with that.

### D-019 · Frontend clock: monotonic time base, slew or snap

- **What:** each update carries position, wall-clock time and rate. The
  frontend translates the time into the `performance.now()` base on
  arrival:
  - **Slew** differences under 150 ms (speed changes by at most 8 %).
  - **Snap** bigger ones, track changes, and frame gaps over 250 ms.

  `src/engine/clock.ts` holds this logic, with Vitest tests.

- **Why:** PROMPT.md §4.2's smoothing rules. `Date.now()` can jump (clock
  sync); `performance.now()` can't.

### D-020 · Vitest now, not in Phase 2

- **What:** Vitest 5 (supports Vite 8), run with `npm test`.
- **Why:** the clock maths needs tests (PROMPT.md §13), and that code
  arrived in Phase 1. This updates D-008.

### D-021 · Media store and clock start outside React

- **What:** `main.tsx` starts the media store and connects the playback
  clock once; React components only read from them.
- **Why:** they live as long as the window. Starting them in a React effect
  would subscribe twice in development (StrictMode runs effects twice).

### D-022 · Debug HUD ships in every build

- **What:** toggled with Ctrl+Shift+H, shown by default only in dev builds.
  The fast numbers (position, snapshot age, FPS) are written to the DOM from
  a `requestAnimationFrame` loop instead of re-rendering React.
- **Why:** it helps diagnose sync problems on any machine, and it's
  invisible unless asked for.

## Phase 2

### D-023 · The lyrics key leaves out the length

- **What:** lyrics key = SHA-1 of the folded clean title and primary artist.
  The cache stores the track length in its own column (primary key
  `(lyrics_key, duration_ms)`), and a lookup takes the closest version within
  3 s. Offsets and your dropped `.lrc` files are keyed by the lyrics key.
- **Why:** PROMPT.md §5.2 puts `round(duration_s / 2)` inside the key, but
  players refine the length mid-song (probe finding D: 171.000 → 170.813 s),
  which would flip the key and miss the cache, your offset and your file.
  Keeping the length in a separate column still keeps a radio edit and an
  extended mix apart.
- **Rejected:** the spec formula as-is.

### D-024 · Lines are parsed in Rust, words are timed in the frontend

- **What:** Rust parses LRC (including exact word tags) and sends timed
  lines. The frontend splits words with `Intl.Segmenter` and estimates their
  timing (`src/lyrics/timing.ts`).
- **Why:** PROMPT.md §7 requires `Intl.Segmenter`, a browser API with ICU
  dictionaries that split Japanese, Chinese and Thai. Doing it in Rust would
  mean bundling megabytes of ICU4X data. This differs from the §3 diagram,
  which puts `lyrics::timing` in Rust.
- **Rejected:** splitting on spaces (breaks Japanese and Chinese).

### D-025 · reqwest with Windows' own TLS

- **What:** reqwest 0.13 with default features off, plus `native-tls`
  (SChannel), `json`, `query` and `system-proxy`.
- **Why:** reqwest's default (rustls + aws-lc) compiles a C/assembly crypto
  library: slower builds, a bigger app. SChannel is built into Windows and
  uses its certificate store, updates and proxy settings.

### D-026 · LRCLIB etiquette and the lookup ladder

- **What:** follows LRCLIB's documented etiquette:
  - User-Agent `Nocturne v<version> (<repository>)`; the link appears once
    `repository` is set in Cargo.toml.
  - One request at a time, 250 ms apart, 6 s timeout.
  - Two retries (0.5 s, 1.5 s) on network/server errors.
  - On 429, waits for `Retry-After` (at most 10 s, plus up to 30 % jitter).

  The ladder follows the spec. Synced beats plain, which beats
  instrumental. Network errors are never cached, and an incomplete plain
  answer isn't either.

- **Changes from testing against the real LRCLIB:**
  - An "instrumental" answer no longer ends the search: a mis-flagged copy
    hid the real synced lyrics of a popular song. The spec lists
    instrumental last (steps 6–7) anyway.
  - Artists match on any credited artist, not only the first: film songs
    credit the composer first ("Mithoon, Arijit Singh").
  - Titles are cleaned with their own artist on both sides. LRCLIB stores
    some songs under YouTube titles like "Ozuna - Coméntale Feat. Akon
    (Video Oficial)".
  - Clean-up now also strips "Title - Artist" suffixes and Spanish/Hindi
    video tags.

### D-027 · One cancellable lookup per track

- **What:** the media thread tells the lyrics service about every track
  change. Each track gets a task on Tauri's async runtime:
  - The order is your file → cache → LRCLIB.
  - It waits up to 2.5 s for the length before calling LRCLIB.
  - It's aborted when the track changes, and a generation number stops late
    results.
- **Why:** a slow network must never delay the next song's (cached) lyrics.
- **Rejected:** a blocking worker thread (a 6 s timeout would hold up the
  next song).

### D-028 · Sync offset per song, plus a fixed head start

- **What:** lyrics time = song position + your offset (+ = lyrics earlier).
  It's saved per song in SQLite and set with ±100 ms, Ctrl+Alt+← / → / 0
  (inside the window for now; global in Phase 6) or by clicking a line,
  which makes that line start now. Clamped to ±30 s. Visuals also start
  120 ms early (`ANTICIPATION_MS`, PROMPT.md §8.1).
- **Why:** your first test showed the highlight landing 100–150 ms after the
  voice, largely the highlight's 120 ms fade-in. Per-song timing differences
  between LRC files and the version you play (one song needed +1257 ms) are
  what the click-to-sync is for.

### D-029 · One shared frame loop

- **What:** `src/engine/frameLoop.ts` ticks the playback clock once per frame
  and hands the position to the HUD and the lyrics view. It runs only while
  someone listens; Phase 3's director builds on it.

### D-030 · Original test lyrics

- **What:** every `fixtures/` file was written for this project: the §17
  demo lines, plus simple phrases of my own in Hindi, Tamil, Japanese,
  Korean, Chinese and Arabic. Committing them is safe.

### D-031 · TypeScript targets ES2022

- **Why:** `Intl.Segmenter` and `Array.at` are ES2022; WebView2 (Chromium)
  supports them.

## Phase 3

### D-032 · Scenes are a pure layout plus a thin DOM writer

- **What:** every style is a pure function of lyrics time (PROMPT.md §8.1).
  Drift Wall is split in two:
  - `layout.ts` works out each word's position, size, label and colour from
    the lyrics and `t`.
  - `DriftWallScene.ts` copies that into the DOM and keeps no other state.
    Word elements are keyed by word, created when a word enters the window
    and removed when it leaves.
  - Only the wall's slow sway has its own clock, which stops while paused.
- **Why:** seeking, pausing and starting mid-song are right by construction.
  The layout is unit-tested without a browser, including a test that visits
  the same times in a different order and gets identical frames.

### D-033 · WebGL2 background in two passes, redrawn at 24 fps

- **What:**
  - The gradient renders at half resolution into an 8-bit texture. Colours
    mix in linear light and are stored sRGB-encoded, so dark tones keep
    their detail.
  - A full-resolution pass adds the vignette, the bottom fade, the paused
    dim and the grain: two hashes per device pixel, strength 0.095, close
    to the grain measured in the references.
  - The whole background redraws at 24 fps, and not at all while frozen
    (paused, or reduced motion).
  - The stage's CSS gradient stays underneath as the fallback (no WebGL2, or
    a GPU reset).
- **Tuned against the Drift Wall reference:** the grey-blue haze reaches 0.38
  screen heights at 80 % strength and the glow 0.27. Wider made the centre
  look grey instead of blue.
- **Why:** the gradient is smooth, so half resolution can't be seen, but the
  grain must stay sharp. 24 fps suits film grain and keeps the background's
  cost independent of the screen's refresh rate.

### D-034 · The stage uses the style's own palette

- **What:** Drift Wall shows its own blue-and-orange palette. Switching
  style blends the background over 800 ms and cross-fades the scenes over
  400 ms. Dusk stays the album-match fallback (Phase 7).
- **Why:** PROMPT.md §8.1 has the palette change when the scene changes,
  which only works if each style has its own. The reference's Dusk stage
  shots may show album-match. Using Dusk everywhere instead is a one-line
  change in Phase 4 if you prefer it.

### D-035 · The director adds the lead time

- **What:** the director adds `ANTICIPATION_MS` (120 ms, D-028) to the time
  it gives every scene, so all styles land words on the voice the same way.

### D-036 · The simulator plays golden files from the real parser

- **What:**
  - `fixtures/parsed/*.json` is the Rust parser's output for each fixture,
    and `src-tauri/tests/fixtures_golden.rs` fails if the parser's output
    changes. After an intended change, regenerate with
    `UPDATE_GOLDEN=1 cargo test --test fixtures_golden`.
  - The simulator (dev builds, Ctrl+Shift+D) takes over the stage through
    `src/stage/override.ts`. It loads on demand, so release builds don't
    contain it.
- **Why:** this replaced the planned `parse` command. The simulator shows
  exactly the real parser's output, the parser gains regression tests, and
  the stage also runs in a plain browser (used for Phase 3's screenshots).

### D-037 · Frame pacing: at least 60 fps, evenly spaced

- **What:** on high-refresh screens the frame loop updates every Nth refresh:
  72 fps on 144 Hz, 60 on 120 Hz and 240 Hz. Screens up to 90 Hz update on
  every refresh.
- **Why:** measured on a 144 Hz screen, the app used 75 % of one core while
  playing at 144 fps, and 41 % at 72 fps (together with D-038). Slow kinetic
  text gains little above 60–72 fps, and every update costs the GPU a full
  redraw. A "match my display" option can come with the settings in Phase 4.

### D-038 · Drift Wall words keep their textures

- **What:** `will-change: transform` on the words and the wall.
- **Why:** without it, Chromium re-rendered each word (and its 24 px soft
  shadow) at every new sway angle. Renderer CPU went from 37 % to 20 % of a
  core. Trade-off: a word can look slightly soft for a moment while it's
  magnified during its landing.

### D-039 · A paused stage sleeps

- **What:** once the dim and any transition have finished while paused, the
  director stops asking for frames. Any change wakes it: a setter call, a
  resize, a seek while paused, or simulator input. The dev frame log only
  observes frames, so it doesn't keep the loop awake.
- **Why:** the idle bar (under 2 % CPU while paused, PROMPT.md §15). Before
  this change, a paused app still drew 144 frames a second (4.5 % of the
  machine).

### D-040 · A stand-in scene for styles not built yet

- **What:** `src/scenes/basic` shows the line being sung, centred, with the
  current word on a label. Every style id works with it, so the simulator,
  style switching and the palettes can be tried for all ten styles.

### D-041 · The Phase 2 list became a panel

- **What:** Ctrl+Shift+L opens the song as a list: click a line to sync it,
  ±100 ms, ⟳ looks the song up again. Ctrl+Alt+← / → / 0 now work anywhere
  in the window, and a short notice shows each offset change.

### D-042 · Dev-only performance tools

- **What:**
  - Dev builds print the frame rate, slow frames and the director's own
    cost per frame to the `tauri dev` terminal every 5 s (the `dev_log`
    command and `src/dev/perfLog.ts`).
  - `scripts/measure-cpu.ps1` measures the CPU and memory of the app and
    its WebView2 processes.
  - `scripts/capture-window.ps1` saves a screenshot of the window, even when
    it's covered.

## Phase 4

### D-043 · App ID and the repository

- **What:**
  - The bundle identifier is `io.github.suganth-s-39.nocturne`, the reverse
    of the GitHub Pages address that belongs to your account.
  - Cargo.toml names the repository, so LRCLIB requests now identify the app
    as `Nocturne v0.1.0 (https://github.com/Suganth-S-39/nocturne)`.
  - Your data stays in `%APPDATA%\Nocturne\`, which doesn't depend on the ID.
    Only WebView2's own profile folder is named after it.
- **Git:**
  - The first commit holds Phases 0–3.
  - `.gitattributes` keeps LF line endings, so Prettier and rustfmt agree on
    every checkout.
  - `PROMPT.md` and `DESIGN_NOTES.md` stay out of git, listed in
    `.git/info/exclude` (this machine only), until you decide whether they
    go public.

### D-044 · Settings: one saved object, checked on load

- **What:** `tauri-plugin-store` writes `%APPDATA%\Nocturne\settings.json`,
  next to the lyrics cache. All settings live in one object that `sanitize`
  checks on load (unknown keys dropped, bad values replaced by defaults,
  numbers clamped), so a damaged or older file can't break the app. They're
  read before the first render (waiting at most 0.8 s) and written 0.4 s
  after the last change.
- **Why:** the spec names the plugin; a single checked object is easy to
  extend later without migrations.

### D-045 · Bundled fonts

- **What:** Nunito, Mulish, Jost, Bodoni Moda and Cascadia Code are bundled
  as variable TTF files from Google's font repository, with their OFL
  licence texts (`src/assets/fonts/`, 1.5 MB in total). A newly chosen font
  is loaded before the scene measures text with it.

### D-046 · Our own wording in the UI

- **What:** the fourth panel is **Colors** (the spec says "Aesthetics"). Its
  rows are Lyrics, Tape label and Past lyrics, and its toggle is Album
  colors. Gallery categories are Kinetic text, Animated scene and Chat view,
  and every style's one-line description is written for Nocturne
  (`src/scenes/info.ts`).
- **Why:** the spec quotes these labels from the reference app. The
  originality rule says not to copy its UI text, and "Colors" also describes
  that panel better.

### D-047 · The source pill opens a panel

- **What:** each music app Nocturne finds gets its own icon, taken from
  Windows (no bundled logos), with a green dot while it plays. Clicking it
  opens a panel with the app's status, Pin / Unpin and Open app. With no app
  found, the pill says so, and its panel explains what to do.
- **Details:** icons come from the Start menu entry
  (`IShellItemImageFactory`). A 30-line PNG encoder writes them, so no image
  crate is needed. Only apps the media thread actually found can be looked
  up or launched.
- **Why:** you left it to me. A click that silently pins is easy to trigger
  by accident, and the panel also explains what pinning does.

### D-048 · Controls for later phases are visible but off

- **What:** Floating (the overlay window), the Album art and Clear
  backgrounds, Album colors and the gallery's Pop out button are greyed out
  with a "Coming soon" tooltip.
- **Done now:** Full screen works on the current monitor (Esc leaves it);
  choosing a monitor comes with Phase 6.

### D-049 · Window size and position remembered in Rust

- **What:** `%APPDATA%\Nocturne\window.json` stores the normal size and
  place plus whether the window was maximized, saved on close. On start the
  window is built hidden, moved there if the place is still on a connected
  monitor, then shown, so it never jumps.

### D-050 · Gallery

- **What:**
  - In the gallery, the stage shrinks to the top 70 % of the window and
    becomes the live preview. A scrolling sheet carries the title block, the
    arrows and dots, and the grid.
  - Each card is the real scene, rendered at 960×600 and scaled down. It
    shows a still moment of the demo and plays only while the pointer is
    over it, so the grid costs nothing at rest.
  - Only styles that are built can be chosen with "Use style".
  - G or scrolling down opens the gallery; Esc, G or scrolling up past the
    top closes it.

### D-051 · Keep the display on

- **What:** while music plays and the setting is on, a dedicated thread
  holds `SetThreadExecutionState(ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED)`.
  It's released when playback stops, the setting is turned off, or the app
  exits.

### D-052 · No animation while minimized

- **What:** the frame loop stops completely while the window is minimized
  or hidden, and restarts when it's restored.
- **Why:** found by measurement. WebView2 keeps running animation frames for
  a minimized Tauri window, so the app kept animating at about half a core
  while minimized (PROMPT.md §12, §15).

### D-053 · Lock and auto-hide

- **What:**
  - Lock (window mode) stops dragging, resizing and maximizing.
  - Auto-hide fades the top bar after 2.5 s without the mouse moving, on the
    stage only, and not while a panel is open or the pointer is over the
    bar. It also hides the pointer over the stage.

### D-054 · Constellation before Web

- **What:** the gallery order puts Constellation before Web, your choice and
  the Phase 5 build order.

## After Phase 4: auto-sync

### D-055 · Auto-sync: lining lyrics up with the singing

- **Problem:** you reported that some songs ran early and some late, so you
  kept dragging the sync slider. LRCLIB files are timed by volunteers
  against one version of a song, so the version you play can be off by a
  fixed amount (your saved offsets were +100 to +1257 ms).
- **What:**
  - While a song with timed lyrics plays, a Rust thread captures what
    Windows is playing (WASAPI loopback, in memory only: nothing is
    recorded, saved or sent) and measures it 100 times a second.
  - Each measure is the voice-band (250–3500 Hz) energy of the centre
    channel (where lead vocals are mixed) and of the sides, plus the
    centre's attacks, tagged with the song position from the media clock.
  - The frontend (`src/sync/align.ts`) slides the lyrics' "someone is
    singing" pattern over that signal, ±3 s in 20 ms steps, keeps the shift
    that correlates best, then fine-tunes it on the line starts.
  - Two confident estimates that agree set the song's offset, saved as
    "auto", with a notice. It needs about 12 s of singing first; files are
    usually only slightly off, so small shifts win ties.
- **Your control:** it's on by default, with a switch in the Screen panel.
  Any offset you set yourself, even a reset to 0, is saved as "manual", and
  auto-sync then leaves that song alone. The Auto button hands the song
  back to it. Offsets saved before this change count as yours.
- **Why:** this is the only way to fix the per-song differences without you
  doing it. It fails safe: when it isn't sure, the file's timing stays.
- **Live results so far:** Galway Girl −240 ms, We Don't Talk Anymore
  −200 / −360 ms on two plays, Counting Stars −470 ms. One song took 44 s to
  become sure. A confidently wrong single reading (+2060 ms) was thrown out
  by the "two must agree" rule.
- **Limits:** a song whose vocals aren't centred, or whose sections repeat
  every 2–3 s, may stay "unsure". With Bluetooth headphones, the delay
  after Windows (100–250 ms) isn't seen, since loopback captures the mix
  before the device.

### D-056 · Auto-sync follows the whole song

- **Problem:** you found that in Galway Girl the middle slows down and the
  lyrics come early there, even though the start was synced. A single offset
  can't fix a file that's timed differently in one section.
- **What:** after locking in, auto-sync keeps listening until the song ends.
  Every 3 s it re-checks the last 24 s; where two confident readings agree
  on a shift at least 150 ms from the current one, it nudges the lyrics
  there (and back later). These passing corrections aren't saved: replays
  start from the locked-in offset and follow again.

## Phase 5

### D-057 · Shared word track for the remaining styles

- **What:** `src/scenes/wordTrack.ts` flattens a song into words (with each
  next start) and knows which long break cleared which words. Lens and the
  later styles use it; Drift Wall keeps its own copy from Phase 3.

### D-058 · Lens: a texture through a shader lens

- **What:** the stack (the current word and up to three either side) is drawn
  once per word with Canvas 2D into a texture, at 1.6× resolution so the
  magnified middle stays sharp. A WebGL shader shows it through a radial
  lens: the sampling point is pulled toward the centre by
  `strength × (1 − r²)`, which magnifies the middle up to about 2× and
  squashes the rim.
- **Animation:** the scroll after each word (300 ms) and the pulse are
  uniforms, so a settled stack draws nothing.
- **Tuning:** the strength runs 0.42 → 0.54 → 0.42 (the spec says
  0.35 → 0.5); at the spec's values the bulge barely showed.

### D-059 · Glyph and the word icons

- **Word map:** `src/glyph/word-icons.json` has 243 words for 140 icons, 94
  synonyms and 122 everyday words that never get an icon. "Baby" is one of
  those, since in lyrics it's almost never a literal baby.
- **Lookup:** a word is lower-cased and trimmed, then tried in simple base
  forms (stars → star, cries/cried → cry, running → run, dancin' →
  dancing → dance), each through the synonym table (spec §9.4).
- **Icons:** Phosphor's filled icons (MIT, dev dependency
  `@phosphor-icons/core`). `npm run icons` copies only the 140 used into
  `src/glyph/icons.generated.ts` as SVG path data (60 KB), and fails if the
  map names an icon Phosphor doesn't have. The licence is in
  `src/glyph/PHOSPHOR-LICENSE`.
- **Colour emoji:** the option in the Colors panel uses Windows' own emoji
  font (Segoe UI Emoji), so nothing extra is bundled.
- **Look:** the last four words, centred, newest at the bottom. The current
  word sits in a solid white tape box (your Tape label colour if you've set
  one), tilted ±2° and leaning 6°. Its icon also shows behind the stack at
  35 % of the window height, 8 % opacity, blurred.

### D-060 · Lens Glyph: the Lens scene with Glyph's touches

- **What:** the same scene as Lens (`new LensScene("lensGlyph")`), so the
  lens, the scroll and the pulse are shared. Glyph's touches are painted into
  the texture before the lens bends it: an icon beside each word that has one
  (right of the current word, left of the others), and the current word in
  the white tape box (tilted ±2°, leaning 6°, your Tape label colour if set).
- **Fit:** a word and its icon shrink together to fit 42 % (current) or 78 %
  (others) of the width, so an icon never pushes a long word out of the lens.
- **Icons:** the same word map, lookup and Colour emoji option as Glyph
  (D-059).

### D-061 · Terminal: lyrics typed as code

- **Code:** each line's words are joined with code punctuation in one of five
  patterns, picked from the line's position so a song always looks the same:
  `a.b.c`, `a.b.c;`, `a(b.c)`, `a { b c }`, `a(b, c);`. Apostrophes stay;
  other punctuation is dropped.
- **Typing:** each word's characters (and the punctuation before it) appear
  over the time that word is sung, at most 70 ms a character; trailing
  punctuation types as the last word ends.
- **Cursor and history:** the red block cursor is solid while typing and
  blinks every 530 ms when idle. The three lines before sit above at 82 %
  size, opacity 0.7 / 0.35 / 0.15 and blur 0 / 1.5 / 3 px, sliding up as a
  new line starts (320 ms). Before the first line, the title and artist show
  as `//` comments above the cursor; so do messages like "no lyrics".
- **Wrapping (from your review: long lines ran off the screen):** lines
  soft-wrap like a real terminal at 86 % of the window's width, breaking
  after code punctuation so words stay whole (only a word longer than a whole
  row is cut). A wrapped line keeps its start fixed while it types instead of
  re-centring on every character. A line with so many rows it would pass the
  bottom edge lifts the whole stack as it arrives, in step with the history's
  slide.
- **Colours:** the spec's code colours; your Lyrics colour replaces the main
  code colour if you've set one.

### D-062 · Terminal Glyph: Terminal with icons and comment lines

- **What:** the same scene as Terminal (`new TerminalScene("terminalGlyph")`),
  so typing, the cursor, the history and wrapping are shared.
- **Icons:** a word with an icon gets it just before it, in a cell two
  characters wide. It appears with the word's first letter and wraps with its
  word. Icons aren't typed characters, so the typing pace doesn't change.
- **Colour (an interpretation; flagged in the review):** the spec asks for
  coloured, colour-emoji-style icons. With the Colour emoji switch on they're
  real emoji. Off (the default), they're Glyph's Phosphor shapes, each in one
  of four code-highlight colours (pink, amber, mint, sky; an icon always gets
  the same one). That keeps the switch meaningful here. Its note in the
  Colors panel now says "instead of flat shapes", since they're no longer
  always white.
- **Comments:** every third lyric line is the plain sentence after `// `,
  all in the comment colour (the spec's "e.g. every 3rd line").

### D-063 · Branches: a line that draws itself

- **Layout:** one continuous wavy line (two sine waves) runs through the
  song.
  - **Words:** each word gets the next branch point along the line, and
    branches alternate up and down. Each has a random height (10–20 % of the
    window) and lean (up to 45 % of its height).
  - **Spacing:** each label is placed clear of the last label on its side,
    at the size that one still has when the new one appears.
  - **Special nodes:** lines get a little extra space between them, and a
    long break gets a ♪ node. The song's title, with the artist, is the root
    node before the first line (not in demo mode). Without lyrics, the title
    and the message are two lit nodes.
- **Timing (from your review: words were appearing late):**
  - **Drawing:** the glowing tip reaches each word's branch point as the
    word starts, moving straight from word to word.
  - **Appearing:** the branch shoots out (0.12–0.22 s) and the label fades
    in (0.08–0.15 s) at the same moment, quicker for quick words. Since the
    director starts words 120 ms before the voice, each word is fully
    readable as it's sung.
  - **Lighting:** one word is lit at a time: bold, full size, on a ringed,
    glowing node. The word before dims to 35 % and shrinks to 62 %, as fast
    as the next word arrives (0.16–0.42 s), so even rap-fast lines show one
    clear word.
- **Camera:**
  - **Panning:** each line (or break) pans into the middle over 0.7 s as it
    starts.
  - **Wide lines:** a line too wide for the window starts near the left, and
    the view follows the tip and the newest label smoothly.
  - **Label limits:** labels are at most 70 % of the window wide (an
    ellipsis cuts off the rest), and a long title moves the view so it fits.
  - **Tests:** they check that the tip and every lit label stay inside the
    window at four window sizes, including 200 %-size text.
- **Drawing:** one SVG holds everything but the labels, and values are only
  written when they change.
  - **Main line:** drawn in 240 px chunks; the chunk under the tip is drawn
    partway with a dash.
  - **Branches, nodes and tip:** the branches are dash-drawn as they grow.
  - **Labels:** HTML, in the lyric font with the text shadow.

### D-066 · Badly timed lyrics: check the timing, keep looking

- **Problem (your report):** "Why This Kolaveri Di? - The Soup of Love" was
  badly out of sync. Its exact LRCLIB match was an unfinished sync:
  - the same line three times within 0.6 s;
  - nine lines dumped into the song's last 4 seconds;
  - long stretches with nothing.

  No offset can fix that, and auto-sync rightly never locked in (confidence
  under 0.06). Ten other entries for the same 4:19 version are well timed
  and agree, but they're titled without "- The Soup of Love".

- **Timing check (`lyrics/quality.rs`):** two kinds of problem count:
  - **rushed:** a line of three or more words followed by the next one
    faster than 14 words a second (quick rap is 8–10);
  - **piled up:** three or more lines starting in the song's last 3 s.

  Three or more problems means broken. All 52 well-timed songs in your
  cache score 0.

- **Lookup:** a broken entry no longer ends the ladder. It's kept as a
  fallback, ahead of plain lyrics, while the search goes on. Among search
  results, well-timed entries win before the closest length does.
- **Main title:** a new round searches the main title, the part before a
  " - " subtitle that title cleaning keeps. Results may match either title.
  The 3 s length check keeps other versions out.
- **Cache:** schema version 3 drops cached entries with broken timing (and
  any auto-sync offset measured against them; yours stay), so those songs
  are looked up again.

### D-064 · Constellation: each line traced star by star

- **What:** each lyric line is its own constellation.
  - **Words:** every word is a four-point star with its label. It appears
    as the word starts, joined by a thin line from the star before.
  - **Lit star:** the newest star is lit: larger, with a halo ring and a
    bold label. Earlier ones shrink and dim.
  - **Line changes:** when the next line starts, the old constellation
    fades and drifts away over 1 s (up, a little sideways, shrinking). With
    reduced motion it only fades.
- **Placing the stars:** a seeded random walk, leaning left to right, inside
  a safe area (12–88 % across, 18–82 % down).
  - **Each step:** the walk tries headings (in 20° turns) and lengths around
    its current heading. It keeps the first spot where the label is clear of
    other labels and stars, the new line crosses none of the line's earlier
    ones, and no line runs through a word.
  - **Fallbacks:** if nothing fits, crossings are allowed first, then lines
    through words, then the clearest spot.
  - **Finishing:** up to four walks are tried, and the finished
    constellation is centred.
- **Labels (an addition to the spec):** a label sits under its star, as
  the spec says, but goes above it when the line to the star comes from
  below. The previous star's label also moves up when the next line leaves
  downward. So no line ever strikes through a word.
- **Long lines:** a line that can't fit cleanly at full size (big text in a
  small window) is drawn smaller, at 85, 72, 60 or 50 %, and only that line.
  Lines are placed the first time they show (a few ms each), not all at
  once, so dragging the Size slider stays smooth.
- **Sky:** tiny background stars are drawn once into three canvas layers.
  Each layer fades in and out on its own period, animated by the
  compositor, so twinkling costs no frames. It stops while paused and holds
  still with reduced motion.
- **Breaks and titles:**
  - A lone ♪ star shows in long breaks.
  - The title (with the artist) is a star before the first line, except in
    demo mode.
  - Without lyrics, the title and the message are two stars.
- **Tests:** stars stay inside the window at four sizes (including 48 px
  text in 700×900 and a short, wide window). Labels stay apart, with no
  crossings or lines through words, and every word is shown and lit as it's
  sung.

### D-065 · Web: each line spun as a web

- **What:** each lyric line is an orb web.
  - **Size and place:** around a hub at about 42 % across and 53 % down,
    up to 45 % of the window's smaller side across.
  - **Threads:** one spoke per word, clockwise from the top, and five rings
    of thread between neighbouring spokes, sagging slightly toward the hub.
    They're thin and see-through (the spec's 35 % white).
  - **Spinning:** a word's spoke spins out, and its node and label appear,
    the moment the word starts. The rings between two spokes spin in once
    both are there, and the last spoke's rings close back to the first.
  - **Short lines:** lines under five words get unlabelled spokes at the
    line's start, so they still look like webs.
- **Nodes and labels:**
  - **Placement:** each node sits at the end of its spoke, alternately long
    and short so neighbouring labels clear each other. Its label goes just
    beyond, pointing outward.
  - **Lit and past:** the lit node is a ringed, glowing dot with a bold
    label. Past words shrink to 62 % and fade to 35 %.
- **Fitting:** each web is as large as allowed while every label stays
  inside the window (below the top bar) and clear of the others. Its hub
  stays as near its place as that allows. A long line in big text uses
  smaller labels, down to 50 %.
- **The spider:** an original, simple geometric figure, white: an oval
  abdomen, a smaller head and eight two-part legs.
  - **Walking:** it walks the outer threads from node to node, setting off
    up to 250 ms early so it arrives exactly as each word starts. It faces
    the way it walks.
  - **Resting:** it rests on the spoke just inside each node, so it never
    covers the word.
  - **Legs:** they swing in two alternating sets of four, driven by the
    distance walked, so they move only while it does.
- **Line changes and breaks:**
  - **Next line:** the old web fades over 0.7 s while the next one is spun
    in the same place, and the spider walks to the first new node.
  - **Long breaks:** the web fades, and the spider goes to the hub and waits
    beside a ♪.
  - **Before the first line:** the title waits under the spider at the hub.
    Without lyrics, the title sits above it and the message below.
- **Tests:** at four sizes, labels stay inside the window and apart, and the
  spider is at each node as its word starts, clear of the word. Every word
  is shown and lit as it's sung.

### D-067 · Thread: the song as a chat

- **What:** a centred column, about 18 font sizes wide (at most 90 % of the
  window). It starts with a small header: the song and artist (not in demo
  mode) over "Today HH:MM", from your clock when the song starts. Then one
  bubble per lyric line.
- **Sides:** lines alternate left (incoming, dark) and right (outgoing,
  blue). When at least three lines (and a fifth of them) carry singer tags
  like "M:", "(Female)" or "[Both]", the singers decide instead:
  - the first singer goes on the left, the next on the right;
  - untagged lines stay with the last singer;
  - the tags aren't shown.
- **Typing:** the bubble being sung shows each word the moment it starts
  (words-on-time rule).
  - **Growing:** the bubble grows to fit the word over 0.12 s, revealing it,
    and the newest word pops 16 % larger, then settles over 0.28 s.
  - **Line breaks:** the layout works them out with the lyric font for every
    word count, so bubbles grow smoothly and stack by their real heights. A
    word too long for a row is cut between letters, never inside one.
- **Scrolling:** a new bubble slides in from below over 0.24 s, pushing the
  older ones up. Near the top they fade out by their top edge, so nothing
  that shows ever leaves the window (tested at four sizes, including 200 %
  text in a short window).
- **Typing dots:** after a pause of 1.5 s or more (or a long break), three
  bouncing dots hold the next bubble's place, on its side, for up to 2.4 s.
- **Look:** generic, not any phone's.
  - **Bubbles:** rounded (pills for one row), in the spec's colours.
  - **Tail:** a small pointer at the lower outside corner of the last bubble
    in a run.
  - **Colour:** your Lyrics colour, if set, colours the text.

  Without lyrics, the message is a centred note under the header.

## Phase 6

### D-068 · The floating window

- **What:** a separate window (PROMPT.md §12.3), see-through, borderless,
  always on top and out of the taskbar. It loads the same page as the main
  window; its label ("overlay") makes it show only the lyrics. Auto-sync and
  the tray/hotkey link run only in the main window, so nothing happens twice.
- **Looks:** the Background setting picks the look.
  - **Gradient:** the style's gradient on a rounded card.
  - **Clear:** no background at all (the director stops drawing it), with a
    stronger text shadow to read over anything. Clear is only offered for the
    floating window.
- **Moving it:** unlocked, you drag it anywhere, or by its edges to resize
  it. A dashed outline and a small toolbar (Lock, Strip, Card/Clear, Window)
  show only while the pointer is over it (your review: the outline was
  always there, even in Clear). The card is solid: at 96 % opaque, busy
  windows behind showed through it.
- **Lock:** makes it click-through, so it's unlocked with Ctrl+Alt+K or the
  tray. Alt+F4 on it goes back to the main window.
- **Placement:** it remembers its place on each monitor, by Windows' monitor
  name, in `%APPDATA%\Nocturne\overlay.json`.
  - **Missing monitor:** if that monitor is gone, it goes back to its place on
    the main monitor, or to the strip there.
  - **Unplugged:** every 2 s a visible floating window that's off every
    screen is brought back.
  - **Strip:** 72 % of the usable width by 20 % of the height, just above
    the taskbar.
- **Startup:** the native side reads the saved mode before the page loads, so
  in floating mode the floating window opens first and the main window never
  flashes.

### D-069 · Tray icon, close button, Start with Windows, one copy

- **Tray:** left-click shows or hides the lyrics. Right-click opens Show/Hide,
  Style ▸, Show lyrics in ▸, Lock, Resync, Settings… (shows the window with
  the Screen panel open), Start with Windows ✓ and Quit.
  - **Ticks:** they follow your settings.
  - **Choices:** anything that changes a setting goes through the page, so it
    behaves exactly like the same choice made in the app.
- **Close button:** it hides Nocturne to the tray by default (Screen ▸ Close
  to the tray). The first time, a note says so, shown when you next see the
  window rather than while it's hidden. Turned off, closing quits.
- **Start with Windows:** a switch in the Screen panel and the tray, using
  the usual Run entry, only while it's on. Started at sign-in, Nocturne waits
  in the tray, unless you left it floating, in which case the floating window
  comes up. (Testing the dev build, the entry would start the dev copy, so
  turn it off after trying it.)
- **One copy:** opening Nocturne again brings the running copy forward.
- **Quit** saves both windows' places first.
- **Plugins:** tauri-plugin-single-instance 2.5, -autostart 2.7 and
  -global-shortcut 2.4 (the 2.x line; 3.0 is alpha), plus Tauri's
  `tray-icon` feature.

### D-070 · Global hotkeys

- **What:** the spec's defaults work while another app has focus:
  - Ctrl+Alt+L show/hide, Ctrl+Alt+K lock;
  - Ctrl+Alt+→ / ← sync ±100 ms, Ctrl+Alt+0 reset;
  - Ctrl+Alt+] / [ next/previous style.

  Keys are stored as the browser's physical key codes ("ctrl+alt+KeyL"),
  which the hotkey crate reads directly, so a binding is the same key on any
  layout.

- **Rebinding:** in Screen ▸ Shortcuts, click a binding and press the new
  keys. Esc cancels and Backspace turns it off. Ctrl, Alt or Win is required,
  so typing is never stolen.
  - **No accidental triggers:** while you record, all hotkeys are paused, so
    a combo that's already bound can still be recorded.
  - **Clashes:** keys used twice are flagged. Windows' own answer per
    binding shows keys another app already holds.
- **Show/hide** is handled natively, so it works while the main window is
  hidden. The rest go to the main window's page.
- **Checked live:** a test program couldn't claim Ctrl+Alt+L, K or ], so
  Nocturne holds them. On some PCs, Intel's graphics hotkeys hold
  Ctrl+Alt+arrows (screen rotation); the Shortcuts list shows that.
- **In-window keys** (Ctrl+Alt+arrows) stay as a fallback for when global
  registration fails. When registration works, Windows delivers the key to
  the global hotkey only, so nothing fires twice.

### D-071 · How the windows share settings; full screen per monitor; pausing

- **Shared settings:** both windows load the same store. A second load
  returns the same instance, which broadcasts every change, so each window
  follows the other (tauri-plugin-store 2.5, read in its source).
- **Native mirror:** the main window mirrors what the native side needs:
  mode, Lock, style, the style list and the close button (`shell_sync`).
  - **Async:** `shell_sync` is async because it may create the floating
    window, and Tauri's docs warn that building a window in a synchronous
    command deadlocks on Windows.
  - **Hotkey registration** stays synchronous: the plugin runs it inline on
    the main thread.
- **Full screen** goes to the monitor chosen in the Screen panel (shown when
  there are two or more). The window leaves full screen, moves onto that
  monitor, then goes full screen again.
- **Covered windows:** Windows doesn't report when a window is completely
  covered, so once a second the native side checks a 4×4 grid of points over
  the main window. If none shows Nocturne, the window is covered (or on
  another virtual desktop), and the page stops animating until it's seen
  again (PROMPT.md §12). The floating window isn't checked: it's always on
  top, and click-through windows don't answer that test.

### D-072 · A smooth gallery (from your review, two rounds)

- **Problem:** scrolling down to the style cards stuttered, and after a
  first round of fixes it still wasn't smooth. Measured in the real window
  with Chromium's own frame timings (on this laptop's Intel UHD graphics,
  144 Hz, 125 % scale):
  - **Not scrolled by the GPU:** the gallery's top is see-through (the
    preview shows through it). At a 125 % display scale Chromium keeps such
    a scroller part of the page, to keep subpixel text, and repaints all of
    it on every frame of a scroll: ~350 tiles per scroll down to the cards.
    This was the main cause.
  - **The dev HUD's frosted glass:** its 12 px backdrop blur was redrawn
    whenever anything moved underneath. With it on (the default in dev
    builds) 15 % of a scroll's frames dropped.
  - **Card shadows:** the lyrics' soft 24 px shadows took 4–10 ms per label
    to draw at a card's size.
  - **Opening:** ten card scenes moved into their cards during the opening
    slide: a 43–56 ms freeze in every opening.
  - **First round:** per-word layer hints and endless animations in the
    cards, overlay-blended grain, the preview animating after you scrolled
    past it, the top bar's frosted pills over the moving gallery.
- **Fixes:**
  - **Scrolled by the GPU** (`will-change: scroll-position`). Text in the
    gallery is smoothed in greyscale instead of subpixel; at 125 % it's hard
    to tell apart.
  - **Cards are built once,** in idle moments after start-up, and kept
    (rebuilt only when your font, colours or icon style change). They take
    their scenes after the opening slide, one per frame, and go back to
    their holder in an idle moment when the gallery closes.
  - **Cards are flat, still pictures:** no layer hints, animations, blend
    modes or text shadows. The card under the pointer becomes its own GPU
    layer (its lift and its playback redraw only itself), plays after the
    pointer rests 120 ms, and cards ignore the pointer while you scroll.
  - **The preview rests** while under 15 % of it shows (its last strip is
    the fade to black). It stays painted: hiding it made the browser
    repaint the whole stage the moment you scrolled back up.
  - **A style picked from the grid** switches in once the glide back up has
    arrived, so building it doesn't share frames with the glide.
  - **Solid instead of frosted:** the top bar's pills in the gallery, and the
    dev HUD, which also rewrites its live fields 20 times a second. Its fps
    line shows the lyrics' rate next to the screen's ("72 lyrics · screen
    144 Hz" unless Match my display is on, D-037).
- **Result** (Intel UHD, preview playing, HUD on):
  - **Smooth scrolls:** 141–142 fps, 0.3–1 % of refreshes missed. With the
    old repaint scrolling the same scroll missed 12–31 %.
  - **Opening:** 137 fps, 2–3 missed refreshes per opening, at its first
    frame and the end of the fade.
  - **A whole visit** (open, scroll, hover, pick a card, arrow through
    styles, close) drops 0.6–0.9 % of frames.
- **Tried and dropped:** holding the preview still while you scroll, and
  every card permanently its own layer. Neither made a measurable
  difference once the gallery scrolled on the GPU.
- **Not changed (your call):** Nocturne renders on the integrated GPU, like
  other WebView2 apps on a laptop with two. Switched to the RTX 3050 with
  Chromium's `--force_high_performance_gpu`, the same visit dropped
  0.2–0.3 % of frames, at the cost of battery and heat while Nocturne runs.

### D-073 · Translations woven into lyrics are dropped (from your report)

- **Problem:** "Gata Only" showed every line in Spanish and English.
  YouTube Music names the artist "FloyyMenor & Cris Mj", and LRCLIB's exact
  match for that is an entry whose every line reads "original^translation".
  Nine clean Spanish entries exist, but the exact match wins the ladder, and
  the quality check (D-066) only looks at timing.
- **What:** when most lyric lines (60 %, at least four) carry a translation,
  only the original, which comes first, is kept:
  - after a separator on the same line: `^`, `|`, `｜`, " / " or " // ";
  - or as a second line with the same timestamp (checked before such lines
    are merged as duets).
    This happens when lyrics are parsed, so cached entries are cleaned too,
    plain (untimed) lyrics as well. A split line's word tags are dropped, as
    they covered the translation too, and its words are estimated instead.
- **Why not detect languages:** separators and paired timestamps say
  "translation" without guessing what language a line is in, and ordinary
  lyrics (a duet line now and then, a slash in a lyric) stay well under the
  60 % bar.
- **Checked:** the real entry (#8995297) parses to its Spanish halves only;
  8 tests cover each format and the cases that must stay untouched.

### D-074 · Album colors: how the cover's colours are picked and kept readable

- **What:** with Colors ▸ Album colors on, the stage, the gallery's preview
  and the floating window take their background and lyric colours from the
  cover of the song that's playing. Each style keeps its own details (the
  Terminal cursor and code colours, Thread's bubbles). The gallery cards
  keep their styles' own palettes, and your three colour rows wait, greyed
  out, until it's off.
- **Reading the cover:** Windows hands over the session's thumbnail, and its
  own image decoder (`Windows.Graphics.Imaging`, no new crate) scales it to
  about 128 px. A worker thread does it, so a slow player never holds up the
  lyrics clock. Players set the cover a moment after the title: the worker
  tries for about 2 s, then looks again 1.5 s later. In the live test,
  YouTube Music's first cover was the previous song's and the second look
  caught the real one.
- **Picking colours** (`src-tauri/src/art/palette.rs`): bars around a video
  still are cut off, then the colours are grouped with k-means (k = 6, in
  OKLab) as the spec asks. The darkest group with some colour becomes
  `deep`, the biggest body colour `base`, a second colour of the cover
  `mid`, and the most vivid bright group `glow`. Each keeps its hue and
  some of its colourfulness but takes the lightness of the styles' own
  palettes (just under their medians), so any cover gives a dark, moody
  stage. Lyrics are near-white, faintly tinted with the cover's hue.
- **Contrast safety:** the line being sung must reach 4.5:1 against the
  background's average, or the background darkens until it does. Past and
  upcoming lines stay dimmer on purpose, as in every style. A test checks
  4.5:1 for 216 single-colour covers across the whole colour cube.
- **No cover** (or nothing playing): Dusk, the fallback since D-034. Between
  songs the last cover's colours stay until the next arrive, then blend over
  800 ms.
- **Event:** the cover travels with its colours in one `palette://album`
  event (and `media_get_state` for windows that open later). The spec's
  `thumbnailDataUrl` on `track://changed` was never filled and is gone:
  adding the cover there would have re-announced the track to the lyrics
  service.

### D-075 · The Album art background

- **What:** Screen ▸ Background ▸ Album art shows the cover itself: filling
  the window, blurred, zoomed in a little and drifting slowly, under the
  same grain, vignette and bottom fade as the gradient. A new song's cover
  cross-fades over the last in 800 ms, and switching between the cover and
  the gradient fades too.
- **Readable, and visible (from your review):** Rust works out how much to
  dim each cover: its average down to 13 % luminance and its brightest tenth
  down to 33 %. White lyrics keep about 5:1 against the average (the 4.5:1
  rule, guarded by a test) and 2.5:1 on the brightest patches, where their
  soft shadows help. The first targets, 6 % and 18 %, left a light cover
  like Justice at a fifth of its brightness: you found it too faint. A slight
  colour boost (×1.2) wins back what the blur averages away, a touch of the
  palette's darkest tone (6 %) ties the cover to the scene, and the vignette
  is 40 % lighter over the cover.
- **Cost:** the cover is a 64 px texture with mipmaps; the blur is nine taps
  from a small mip level in the half-resolution pass, redrawn at the grain's
  24 fps. Measured on the Intel GPU, the stage's load with Album art was the
  same as with the gradient, within noise.
- **Without a cover:** the gradient shows until one arrives.

### D-076 · Your own backgrounds: pictures and looping videos (your request)

- **What:** Screen ▸ Background ▸ Your own shows a picture or a looping
  video of yours behind the lyrics. Your backgrounds are thumbnails in the
  panel: click one to use it, × to remove it, + Add opens Windows' file
  picker (several files at once), and files dropped on the window are added
  and shown straight away. A Darken slider (0–85 %, 40 % to start) keeps the
  lyrics readable, with a little extra darkening toward the edges.
- **Kept, not linked:** Nocturne copies each file into
  `%APPDATA%\Nocturne\backgrounds\`, so moving or deleting the original
  doesn't break it. Removing one deletes only that copy.
- **Served by the app:** the windows load them from a small built-in server,
  `http://background.localhost/<name>`. It hands videos over in 2 MB pieces
  (HTTP byte ranges), so long videos stream and loop without loading whole,
  and it serves only plain file names from that folder. Tauri's own file
  server (the asset protocol) would have downloaded an extra crate
  (`http-range`), and its file picker plugin a few more; Windows' own picker
  (`IFileOpenDialog`) comes with the `windows` crate already here.
- **Shown as they are:** your picture or video fills the window (cropped
  like CSS "cover"), without Nocturne's film grain, which would change your
  picture. While it shows, the WebGL background is hidden and stops drawing.
- **Videos** play muted and loop. They pause while Nocturne can't be seen
  (minimised, covered by other windows, or scrolled past in the gallery), in
  the floating window's Clear look, and when Windows asks for reduced motion
  (then one frame shows). They play as MP4 (H.264) or WebM; a file WebView2
  can't play shows a notice saying so. QuickTime and Matroska files are
  offered as MP4 and WebM, which plays the usual ones.
- **Phase 9 note:** the strict CSP must allow `http://background.localhost`
  for pictures and video (`img-src`, `media-src`).
- **Checked live:** a test picture and a test video added to the folder,
  listed, shown, the video looping and pausing while covered or scrolled
  past, the panel's tiles, and removal through the app. Rust tests cover
  byte ranges, names and what the server refuses. The picker and dropping
  files are yours to try.

## Phase 9

### D-077 · The app icon: a crescent moon over a line of lyrics

- **What:** your pick of the drafts: a crescent moon with a soft halo above
  two rounded bars, the line being sung and the next one, fainter, on a
  night gradient (deep blue to plum) in a rounded square. It's drawn as SVG
  (`src-tauri/icons/source/app-icon.svg`) and every size comes from
  `npx tauri icon` on it; the Android and iOS sets that command also makes
  are deleted (Nocturne is Windows-only). The window, taskbar, tray and
  installer all use it.
- **Why:** two bold shapes stay readable at 16 and 32 px, it says "night"
  and "lyrics" at once, and it's original: nothing from the reference app.

### D-078 · Version 1.0.0 and the installer

- **What:**
  - Version 1.0.0 in `package.json`, `Cargo.toml` and `tauri.conf.json`.
  - Only the NSIS installer is built (`targets: ["nsis"]`); `"all"` would
    also build an MSI, with a WiX download of its own.
  - It installs for the current Windows user (`installMode: currentUser`),
    so there's no admin prompt.
  - WebView2: `downloadBootstrapper` (Tauri's default, written out): only if
    WebView2 is missing does the installer fetch Microsoft's small
    bootstrapper, which installs it. Windows 11 and up-to-date Windows 10
    already have it.
  - Publisher "Nocturne" (shown in Settings ▸ Apps), copyright in your name
    to match the LICENSE, the GitHub repository as the homepage, category
    Music. No licence page in the installer: MIT asks nothing of the person
    installing.
- **Not signed:** without a code-signing certificate, SmartScreen warns the
  first time the installer runs. The README says what to click.
- **Uninstalling keeps your data:** Tauri's uninstaller offers "Delete the
  application data", but that removes only the folders named after the app
  ID (WebView2's cache). Nocturne's settings, lyrics cache and backgrounds
  live in `%APPDATA%\Nocturne\` and stay until you delete that folder, as
  the README says. Making the tick box remove it too would need an
  uninstaller hook that can't be tested here without deleting your data.
- **Developer tools stay out:** Tauri bundles every binary of the crate, so
  the first installer also shipped `probe.exe` and `lookup.exe`. They now
  need the `devtools` feature (`required-features` in `Cargo.toml`), which
  release builds don't turn on; run them with `--features devtools`.
- **Tools on D:** `useLocalToolsDir` keeps the downloaded NSIS tools in
  `src-tauri/target/.tauri/` instead of `%LOCALAPPDATA%` on the nearly
  full C:.
- **Rejected:** `embedBootstrapper` (1.8 MB more in every download, and the
  bootstrapper needs the internet anyway), `offlineInstaller` (about 127 MB
  more), MSI.

### D-079 · A strict content security policy (replaces D-009)

- **What:** `app.security.csp` lists exactly what the pages may load:
  - scripts, styles and fonts only from Nocturne itself;
  - images from Nocturne, `data:` URLs (album covers, the gallery's grain),
    `blob:` URLs (the player icons) and your own backgrounds
    (`http://background.localhost`);
  - video only from your own backgrounds;
  - network only Tauri's IPC (`ipc:` and `http://ipc.localhost`);
  - no plugins, frames, form posts or base-URL changes.

  Tauri adds hashes for its own start-up scripts.

- **Built app only:** in `tauri dev` the page comes straight from Vite's
  server, where Tauri doesn't add the header (Tauri 2.12's source only does
  for its own protocol on desktop), so hot reload keeps working.
- **Checked in the release build:** the header arrives as written; commands
  and events work over `ipc.localhost`; reloading and walking the whole
  gallery (every style, Cascadia Code) caused no violation; a test image
  from another site was blocked, while a video address on
  `background.localhost` was allowed through.
- **Why:** lyrics, covers and your files come from outside. If any of it
  ever reached the page as markup, the policy keeps it from running
  scripts or sending anything anywhere. All network access is in Rust.

### D-080 · README pictures: stills, not GIFs

- **What:** one 1280×720 JPEG per style (about 145 KB each, 1.4 MB in
  all) in `docs/images/styles/`, taken from the simulator playing the
  original demo song, with the controls hidden, the plain gradient and the
  default icons. Your own settings were put back afterwards.
- **Why:** PROMPT.md §14 asks for GIFs. The film grain changes every frame,
  so a GIF of any style would be several megabytes and banded (GIFs have 256
  colours). Stills show each style as it really looks. A video in a README
  has to be uploaded through GitHub's web editor.
