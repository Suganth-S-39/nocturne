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
- Not verified yet (both measured in Phase 9, below):
  - CPU while paused since the sleep change (target under 2 %), and that a
    minimized window does no work. To check: pause the music with the Debug
    HUD hidden (it keeps the frame loop running while open) and run
    `scripts/measure-cpu.ps1`.
  - Memory: 540 MB working set in a dev build, against a target under
    250 MB. Re-measure in a release build in Phase 9.
- Glows: Drift Wall's was checked against its reference. The other styles'
  palettes get tuned with their scenes in Phase 5.

## Phase 4 · App chrome — ✅ approved

- [x] Repo: first git commit (Phases 0–3), app ID
      `io.github.suganth-s-39.nocturne`, repository URL in the LRCLIB
      User-Agent (D-043)
- [x] Saved settings (`tauri-plugin-store`, `%APPDATA%\Nocturne\settings.json`),
      checked on load (D-044); bundled OFL fonts (D-045)
- [x] Top bar:
  - Size · Font · Screen · Colors menu; source pill with each app's own
    icon and a status dot; Lock and Resync; window buttons
  - one panel at a time, Esc or a click outside closes it
  - controls fade after 2.5 s without the mouse moving (D-053)
- [x] Panels:
  - Size: 50–200 %, Reset
  - Font: the seven fonts, each shown in itself
  - Screen: Window / Full screen, Always on top, Hide controls, Keep the
    display on (D-051), Match my display (D-037), sync slider for the
    current song
  - Colors: Lyrics / Tape label / Past lyrics with the in-app colour picker
    (square, hue, opacity, hex, recent colours) and Reset colors
- [x] Source panel: status, Pin / Unpin, Open app (D-047)
- [x] Gallery (G, or scroll down): live preview with name, description,
      "Use style", arrows and dots, plus a grid of real mini-renders (D-050)
- [x] Window size, position and maximized state remembered (D-049)
- [x] No animation while minimized (D-052)
- [x] Tests: 87 Rust unit tests (+1 manual icon test) + golden + replay;
      77 Vitest tests (settings, colour picker, luminance, frame-loop
      suspension, …); clippy, ESLint, Prettier, typecheck clean
- [x] Checked in the browser preview: every panel, the colour picker (live
      colour change, reset), Font switching (Nunito loads and is measured),
      gallery and cards, auto-hide
- [x] Checked in the real app:
  - top bar in WebView2, with Spotify's real icon, green playing dot and pin
    badge
  - your toggles (Match my display, Keep the display on) saved to the file
  - Calculator's icon extracted correctly (manual test)
- Not verified yet:
  - CPU while minimized since D-052 (it was half a core before the fix)
  - window position restored after a restart
  - Lock, Always on top and Full screen in the real window
  - the keep-awake request itself (`powercfg /requests` needs an admin
    console)
- Waiting for later phases (shown greyed out): Floating window and Pop out
  (Phase 6), Album art background and Album colors (Phase 7), Clear
  background (overlay, Phase 6), choosing a monitor (Phase 6)

## After Phase 4 · Auto-sync — ✅ built, tuning with your songs

- [x] Listens to what's playing (WASAPI loopback, in memory only) and lines
      the lyrics up with the singing: locks in a song's offset once it's sure
      (D-055), then follows drifting sections (D-056)
- [x] Offsets remember who set them (yours always win; schema version 2)
- [x] Screen panel: Auto-sync switch, status ("listening", "set by
      auto-sync", "couldn't tell"), Auto button to hand a song back
- [x] Tests: FFT and audio features (Rust); alignment on synthetic songs
      (early, late, already right, faint voice, not enough singing, no voice)
- [x] Live: locked in on Galway Girl, We Don't Talk Anymore and Counting
      Stars; you confirmed Galway Girl's start
- [x] Badly timed LRCLIB entries (your report on "Why This Kolaveri Di?"):
      the lookup now checks a found entry's timing and keeps searching past
      a broken one, with an extra round under the main title; the cache
      (schema version 3) forgot the broken entries it held (D-066); you
      confirmed the song is in sync now
- Next: check that following fixes Galway Girl's middle; collect more songs
  to tune the thresholds

## Phase 5 · Remaining styles (review after every two) — ✅ approved

- [x] Lens: stack through a WebGL lens, scroll and pulse per word, title
      card, ♪ in long breaks (D-058)
- [x] Glyph: centred stack with icons, white tape box, ghost icon behind the
      stack, colour-emoji option; word → icon map with base forms and
      synonyms (D-059)
- Review stop: Lens + Glyph approved
- [x] Lens Glyph: Lens with Glyph's icons and white tape box drawn into the
      texture (D-060)
- [x] Terminal: lines typed as code at the singing's pace, red block cursor,
      dimming and blurring history; long lines soft-wrap and lift the stack
      instead of running off the screen (D-061)
- Review stop: Lens Glyph + Terminal approved
- [x] Terminal Glyph: Terminal with an icon before each word that has one
      (code-highlight colours, or colour emoji) and every third line a
      `// comment` (D-062)
- [x] Branches: a wavy line draws itself; each word grows a branch to a
      labelled node as it's sung, alternating up and down; the view pans to
      each line and follows the tip on wide ones; title root node, ♪ in long
      breaks (D-063)
- Review stop: Terminal Glyph + Branches approved
- [x] Constellation: each line a constellation of four-point stars traced
      word by word, labels kept apart and never struck through, the newest
      star lit; old constellations drift away; twinkling sky (D-064)
- [x] Web: each line spun as an orb web, one spoke per word, rings as words
      arrive; an original geometric spider walks to each word's node as it
      starts; ♪ at the hub in long breaks (D-065)
- Review stop: Constellation + Web approved
- [x] Thread: the song as a chat, a bubble per line typing in word by word
      (the newest word pops), alternating sides or by singer tags, typing
      dots in pauses, older bubbles scrolling up and fading (D-067)
- Review stop: Thread approved: all ten styles built

## Phase 6 · Window modes and system integration — ✅ approved

- [x] Floating window: see-through, always on top, out of the taskbar; card
      or Clear; drag, resize by the edges, Strip preset; Lock =
      click-through; remembered per monitor, brought back if its monitor
      goes; the gallery's pop-out opens it (D-068)
- [x] Tray icon and menu; the close button hides to the tray (with a
      one-time note); Start with Windows; one copy at a time (D-069)
- [x] Global hotkeys with the spec's defaults, rebindable in Screen ▸
      Shortcuts, clashes and taken keys shown; checked live that Nocturne
      holds them (D-070)
- [x] Settings shared between the two windows; full screen on a chosen
      monitor; animation pauses while the main window is completely covered
      (D-071)
- [x] Plugins: single-instance 2.5, autostart 2.7, global-shortcut 2.4, plus
      Tauri's tray feature (with your OK)
- [x] Your first look: the floating window works over your desktop. Fixed
      from it:
  - the dashed outline now shows only while the pointer is over the window;
  - the card is solid;
  - the gallery no longer stutters (D-072);
  - and, from your second look, it's smooth: scrolled by the GPU, cards drawn
    after the opening slide, no shadows in the cards, a solid dev HUD.
    Scrolling runs at 141–142 fps on the Intel GPU (D-072). You confirmed
    it's smooth on your screen.
- Lyrics on the Windows lock screen aren't possible: it runs on a separate,
  secure desktop that apps can't draw on, and Windows 11 keeps it for its
  own widgets and the media controls.
- Not yet seen on your screen: the tray, click-through, Start with Windows
  at a real sign-in, a second monitor

## Phase 7 · Album-match colours and contrast safety — ✅ approved

- [x] Cover of the song that's playing, read from Windows and decoded by its
      own image decoder on a worker thread; a second look catches covers that
      players swap in late (D-074)
- [x] Colours from the cover: k-means in OKLab, roles placed at the styles'
      lightness, near-white lyrics; contrast safety keeps the sung line at
      4.5:1 or better (D-074)
- [x] Colors ▸ Album colors: the stage, the gallery's preview and the
      floating window follow the cover, blending over 800 ms; Dusk without
      a cover; your own colour rows wait while it's on
- [x] Screen ▸ Background ▸ Album art: the cover, blurred and dimmed for the
      lyrics, cross-fading between songs (D-075)
- [x] Tests: 17 Rust tests for covers and colours (contrast across 216
      covers, bars cut off, dimming), 4 for the frontend theme
- [x] Checked live: covers read from YouTube Music, colours picked, a late
      cover swap caught; in the window, album colours, the Album art
      background, its cross-fade and the Colors panel, with sample covers
      (nothing was playing then); no extra GPU load for Album art
- [x] From your report: lyrics that carry a translation on every line
      ("Gata Only" in Spanish and English) now show the original only (D-073)
- [x] From your look at Album art with Justice: the cover was too faint; it
      now shows more than twice as bright and more colourful, lyrics still
      at 4.5:1 or better on average (D-075)
- Not yet seen on your screen: Album colors with your music

## ~~Phase 8 · Browser companion for YouTube Music~~ — dropped

Browser tabs aren't supported (D-016), and the probe showed the YouTube Music
app's timeline is accurate without help.

## Your own backgrounds (your request, before Phase 9) — ✅ built, in use

- [x] Screen ▸ Background ▸ Your own: pictures and looping videos behind the
      lyrics, with a Darken slider (D-076)
- [x] Added with Windows' file picker or by dropping them on the window;
      Nocturne keeps its own copy; × removes it
- [x] Videos pause while Nocturne can't be seen, and with reduced motion
- [x] Checked live with a test picture and video; Rust tests for the server
- [x] Used by you with pictures of your own

## Phase 9 · Polish and ship — ✅ built, awaiting your review

- [x] App icon: a crescent moon over a line of lyrics (your pick), in every
      size, used by the window, taskbar, tray and installer (D-077)
- [x] Version 1.0.0 and the installer's settings: NSIS only, installs for
      your user without admin rights, WebView2 fetched only when missing,
      publisher "Nocturne" (D-078)
- [x] Strict content security policy, checked in the release build: nothing
      Nocturne needs is blocked, and a test image from another site is
      (D-079)
- [x] Performance pass on the release build (PROMPT.md §15), at 1920×1080
      on the Intel UHD graphics, 144 Hz:

  | Target                               | Measured                               |
  | ------------------------------------ | -------------------------------------- |
  | Window visible in under 1.5 s        | 0.48–0.60 s (installed app, four runs) |
  | CPU under 8 % while animating        | 2.8 % of the machine at 144 fps        |
  | CPU under 2 % while paused           | 0.01 % (the stage sleeps)              |
  | No work while minimized              | 0.00 %, and 0.00 % while covered       |
  | Memory under 250 MB                  | 207–235 MB, as Task Manager counts it  |
  | 60 fps on integrated graphics, 1080p | 144 fps                                |

  Memory is the private working set of all seven processes (the app and
  WebView2's), which is what Task Manager's Memory column shows. Adding
  up their full working sets counts shared memory once per process and
  gives 505–546 MB: that's where the earlier "540 MB" came from. Paused
  was measured in the dev build, whose figure is an upper bound. The first
  content paints about 0.55 s after launch.

- [x] README: a still of each style (stills, not GIFs: D-080), install and
      build steps, how sync works, an architecture diagram, credits; MIT
      LICENSE
- [x] The installer, `Nocturne_1.0.0_x64-setup.exe` (with your OK for the
      NSIS tools, kept on D:): installed silently for your user, Apps entry,
      Start menu and desktop shortcuts checked, launched from its folder,
      then uninstalled: program, entry and shortcuts gone, your data kept
- [x] The developer tools (`probe`, `lookup`) no longer ship in the
      installer; they need `--features devtools` now (D-078)
- Not timed in this pass: how fast lyrics appear after a track change
