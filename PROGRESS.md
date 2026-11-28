# Progress

Phase plan from PROMPT.md §14. Each phase stops for review.

## Phase 0 · Setup and design notes — ✅ done

- [x] Rust toolchain (stable MSVC 1.100.0) installed on D: (see DECISIONS D-001)
- [x] Tauri 2.12 + Vite 8 + React 19 + TypeScript 6 scaffold, demo removed
- [x] Frameless main window: custom title bar (drag, double-click maximize,
      minimize / maximize-restore / close), 1280×800, min 720×480, dark
      background, title from `productName`
- [x] ESLint + Prettier + strict TS; `cargo fmt` + `clippy -D warnings` clean
- [x] All 18 reference screenshots read; DESIGN_NOTES.md written
- [x] Palettes sampled (`scripts/sample_palettes.py`) → `src/theme/palettes.ts`
- [x] DECISIONS.md, PROGRESS.md, README.md
- [ ] Visual check of the Windows 11 rounded corners (couldn't capture it:
      the window was minimized during the check)

## Phase 1 · Media detection and clock — ✅ done

- [x] `probe` binary: every GSMTC session every 250 ms, live view or JSON log
      (`cargo run --bin probe`), plus `scripts/analyze_probe.py`
- [x] Recorded Spotify, the YouTube Music app and Chrome/Edge tabs; report in
      `docs/phase1-probe-report.md`; plan adjusted (DECISIONS D-015)
- [x] Scope: Spotify and the installed YouTube Music app only (D-016)
- [x] Media thread: GSMTC sessions, metadata settling, session picker, position
      clock (seek / stall / track change / no-timeline rules), events
      `track://changed`, `playback://state`, `sources://list`, commands
      `media_get_state`, `media_pin_source`, `media_resync`
- [x] Frontend clock (slew < 150 ms, snap otherwise), media store, Debug HUD
      (Ctrl+Shift+H)
- [x] Tests: 39 Rust unit tests, 2 replay tests on the anonymised recording,
      11 Vitest tests
- [x] Live check with you: right title/artist and a smoothly advancing
      position for Spotify and the YouTube Music app; pause, skip and
      switching between the two all followed; seeking in the YouTube Music app
      snapped the position every time (9 seeks in the log)
- Not verified live: seeking in Spotify (the seek rule is the same code for
  every player and is unit-tested); the Spotify desktop (non-Store) version;
  system sleep/resume

## Phase 2 · Lyrics pipeline — ✅ done

- [x] Original test lyrics in `fixtures/` (dense rap, long gaps, Hindi /
      Tamil / Japanese / Korean / Chinese / Arabic lines, enhanced word tags,
      unsynced text, parser edge cases)
- [x] Rust: title/artist clean-up and lyrics key, LRC parser, SQLite cache
      (`%APPDATA%\Nocturne\nocturne.db`, not-found answers kept 24 h),
      dropped `.lrc` files (`%APPDATA%\Nocturne\lyrics\`), LRCLIB client and
      lookup ladder, lyrics service (one cancellable task per track),
      `lookup` tool (`cargo run --bin lookup`)
- [x] Lyrics key without the length (D-023); ads and half-loaded tracks
      skip the lookup
- [x] Frontend: word timing (Intl.Segmenter, syllable estimates, gaps,
      unsynced spread), lyrics store, shared frame loop, temporary lyrics view
      (current line + word, click a line to sync, ±100 ms,
      Ctrl+Alt+← / → / 0), Debug HUD shows lyrics source and offset
- [x] Tests: 80 Rust unit tests + 2 replay tests, 36 Vitest tests
- [x] Real LRCLIB: well-known songs incl. two Hindi film songs found synced
      in Devanagari
- [x] Live with you: 18 songs played, 16 with synced lyrics (the 2 misses:
      one now found after a title-matching fix, one a cover whose length
      matches no LRCLIB version); highlight timing fine after the 120 ms head
      start, with click-to-sync for songs whose LRC is offset (one needed
      +1257 ms)
- Not done yet: exact word timing from LRCLIB's word-synced records
  (`lyricsfile`); a global offset for all songs (Phase 4/6 with settings and
  hotkeys)

## Phase 3 · Rendering foundation — ✅ done

- [x] WebGL2 background: the palette's blobs drifting on 30–60 s orbits,
      film grain (24 fps, one device pixel each), vignette and bottom fade,
      gradient at half resolution, CSS fallback, 800 ms palette blend (D-033)
- [x] Director: one frame loop for the scene and the background, 400 ms
      scene cross-fade, paused dim (scene and background), demo loop while
      nothing plays, sleeps while paused (D-039)
- [x] Scene interface (`src/engine/scene.ts`), with `setPaused` and
      `setOptions` added to the spec's sketch; a stand-in scene for the
      styles not built yet (D-040)
- [x] Drift Wall:
  - zig-zag stack on a tilted, swaying wall; words land from the right and
    in front of the wall
  - tape label on the word being sung; the previous word stays white, older
    ones turn secondary and fade after about five rows
  - sizes follow emphasis, and long words shrink to fit
  - title card before the first line, interlude mark in long breaks,
    no-lyrics card
  - reduced motion: a flat wall and fades only
- [x] Simulator (dev builds, Ctrl+Shift+D): test files, play / pause / scrub,
      0.5–2× speed, exact vs estimated word timing, text size, all ten
      styles, and jumps to intro / break / unsynced / no lyrics / paused
      (D-036)
- [x] The lyrics list moved to a panel (Ctrl+Shift+L); offset hotkeys work
      anywhere, with a notice (D-041)
- [x] Tests: 81 Rust (80 unit + the golden parser files) + 2 replay tests;
      65 Vitest tests (the Drift Wall layout incl. seek safety, easing,
      colour, stage content, frame pacing)
- [x] Checked in the real app (WebView2):
  - Drift Wall matches the reference mood, compared side by side at the
    reference's window size
  - Devanagari and Tamil words render and fit on the label
  - a live song played with its lyrics on the wall
- [x] Performance on your machine (144 Hz screen, 12 threads) while playing:
      a steady 72 fps, no slow frames, 0.1 ms of director work per frame,
      CPU 41 % of one core (3.4 % of the machine), down from 6.2 % before
      D-037 and D-038
- Not verified yet:
  - CPU while paused since the sleep change (target under 2 %), and that a
    minimized window does no work. To check: pause the music with the Debug
    HUD hidden (it keeps the frame loop running while open) and run
    `scripts/measure-cpu.ps1`.
  - Memory: 540 MB working set in a dev build, against a target under
    250 MB. Re-measure in a release build in Phase 9.
- Glows: Drift Wall's was checked against its reference. The other styles'
  palettes get tuned with their scenes in Phase 5.

## Phase 4 · App chrome

- [ ] Top bar, popovers, colour picker, source pill, lock/resync, auto-hide,
      Stage ↔ Gallery, carousel, grid, persisted settings
- [ ] Bundle fonts (Nunito, Mulish, Jost, Bodoni Moda, Cascadia Code; OFL)
- [ ] Tune popover translucency against the references

## Phase 5 · Remaining styles (review after every two)

- [ ] Lens · Glyph (+ icon map) · Lens Glyph · Terminal · Terminal Glyph ·
      Branches · Constellation · Web · Thread

## Phase 6 · Window modes and system integration

- [ ] Fullscreen, overlay window, click-through lock, multi-monitor + DPI,
      tray, global hotkeys, autostart, single instance

## Phase 7 · Album-match colours and contrast safety

## ~~Phase 8 · Browser companion for YouTube Music~~ — dropped

Browser tabs aren't supported (D-016), and the probe showed the YouTube Music
app's timeline is accurate without help.

## Phase 9 · Polish and ship

- [ ] Strict CSP (DECISIONS D-009)
- [ ] Original app icon (replace the template's Tauri icons)
- [ ] NSIS installer with the WebView2 bootstrapper, README with GIFs,
      architecture diagram, attributions, LICENSE
