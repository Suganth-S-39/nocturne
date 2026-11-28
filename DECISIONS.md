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

### D-009 · CSP stays off until there is content to protect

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
