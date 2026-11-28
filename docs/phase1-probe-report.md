# Phase 1 probe report — what each player gives us

**Recorded** 2026-11-26 on Windows 11 (build 26300), 348 s at 250 ms
sampling: 1,661 samples and 166 change events. You played each source with
play / pause / seek / skip. Raw log: `logs/probe-2026-11-26.jsonl`
(git-ignored, it holds listening history).

**Players:** Spotify 1.310.2586.0 (Microsoft Store version), Chrome
158.0.8127.37, Edge 158.0.4370.33, and YouTube Music installed as a Chrome
web app.

**Reproduce:**

```powershell
cd src-tauri; cargo run --bin probe -- --log ..\logs\probe.jsonl
```

```powershell
python -I scripts/analyze_probe.py logs/probe.jsonl
```

## Per source

|                                    | Spotify (Store)                                      | YouTube Music app                        | Chrome tab                            | Edge tab                               |
| ---------------------------------- | ---------------------------------------------------- | ---------------------------------------- | ------------------------------------- | -------------------------------------- |
| App id (AUMID)                     | `SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify`       | `Chrome._crx_cinhimbnkk…`                | `Chrome`                              | `MSEdge`                               |
| Name Windows shows for it          | Spotify                                              | YouTube Music                            | Google Chrome                         | Microsoft Edge                         |
| Title / artist                     | yes / yes once playing (artist **empty** while idle) | yes / yes                                | yes / yes                             | yes / yes                              |
| Album                              | yes                                                  | never                                    | arrived ~4 s into the track           | never                                  |
| Album artist                       | yes once playing                                     | never                                    | never                                 | never                                  |
| Duration (`EndTime`)               | yes once playing (**0** while idle after launch)     | whole seconds first, refined within ~3 s | same                                  | same                                   |
| Playback rate                      | **not provided**                                     | 1.0 playing, 0.0 paused                  | same                                  | same; 0.0 for a moment while seeking   |
| Timeline refresh while playing     | **every ~4.5 s** (also while paused)                 | **only on events**                       | only on events                        | only on events                         |
| Longest silence while playing      | 4.5 s                                                | 35 s                                     | 30 s                                  | 39 s                                   |
| Interpolation error at next update | median 0 ms, 85 % within ±50 ms                      | −16 ms after 35 s                        | −10 ms after 30.6 s                   | up to −297 ms right after start / seek |
| Seek                               | not exercised                                        | not exercised                            | reported at once (3 events in 130 ms) | reported at once                       |
| Pause                              | reported at once                                     | reported at once                         | reported at once                      | not seen in this recording             |
| Track change                       | timeline first, title/artist **~310 ms later**       | not exercised                            | not exercised                         | metadata and timeline together         |

"Only on events" means play, pause, seek, track change and duration
refinement.

## Answers to the two questions in PROMPT.md §4.3

**Does the browser timeline update?** Yes (Chromium 158), but only when
something happens, never as a periodic heartbeat. Between events the
position has to be interpolated, and that interpolation is excellent: after
35 s and 30 s without any update it was only 16 ms and 10 ms off. The
optional Phase 8 browser extension is **not needed**.

**What does Spotify provide?** Everything, once a track is actually
playing: a full snapshot every ~4.5 s, accurate to ±50 ms in 85 % of
updates. Three surprises:

- The Store version's app id isn't `Spotify.exe`.
- It reports no playback rate.
- It has start-up quirks (findings B and E).

## Findings that change the plan

**A. The spec's stale-timeline rule would misfire on every browser.**
§4.2 says a timeline unchanged for more than 3 s while playing should switch
to a local clock. Browsers legitimately stay silent for 30 s+ while staying
accurate, so that rule would mark all of them "estimated" after 3 s.

- _Proposal:_ use the local-clock fallback only when a source gives no
  timeline at all: `EndTime == 0` and position stuck at 0 for over 3 s while
  playing, or `LastUpdatedTime` never set. Otherwise trust interpolation.

**B. "Playing" doesn't always mean the position moves.** At the start of
playback, Spotify reported "Playing" while its position stayed frozen for
4.5 s. Interpolation ran 4.5 s ahead until the next update yanked it back.

- _Proposal:_ when a fresh update shows the position hasn't advanced
  although the player says "Playing", hold the clock at that position until
  an update shows movement, and mark sync as "estimated" meanwhile.

**C. A track change arrives in pieces.** Spotify sent the new track's timeline
(position 0, new duration) about 310 ms _before_ the new title and artist.
For a moment, the old title paired with the new duration.

- _Proposal:_ treat a track as settled once its title and artist have been
  unchanged for 400 ms (not 250), and read the duration at that moment.
- A later duration change of under 2 s is a refinement, not a new track.

**D. Durations get refined.** Browsers first report whole seconds (e.g.
171.000 s), then the precise value (170.813 s) a few seconds later. The
§5.2 `track_key` uses `round(duration_s / 2)`, which can flip on that
refinement.

- _For Phase 2:_ derive the key once, when the track settles, or make it
  tolerant to small changes.

**E. Metadata can be incomplete.** After launch, Spotify showed the last
track as paused with title and album but **no artist** and **no duration**,
for minutes, until playback started.

- _Proposal:_ don't look up lyrics until both title and artist are present.

**F. YouTube Music ads look like songs.** In the Edge tab, an ad came through
as a 20-second "track" with the advertiser as artist and no ad marker.

- _Proposal:_ treat tracks of 30 s or less as non-music: show the quiet idle
  state and skip the lyrics lookup.

**G. YouTube Music can't be recognised in a browser tab.** Windows only says
`Chrome` or `MSEdge`, not which site is playing. Window titles don't help:

- The Chrome tab's window was titled just "YouTube Music - Google Chrome";
  Edge's included the song.
- A Bing search page _also_ matched "youtube music".
- A window title only shows the active tab anyway.

The installed YouTube Music app, on the other hand, is identified reliably
by its app id and display name.

- _Proposal:_ source kinds become `spotify | ytm | browser | other`.
  - `ytm` = the installed app.
  - `browser` = any Chrome/Edge/Brave tab, shown with the browser's own
    name and icon.
  - Lyrics work the same for all of them.

**H. Windows' "current session" is unreliable.** It flipped 14 times while
Spotify sat paused and Edge played. The spec already ranks it last; this
confirms it shouldn't be trusted.

**I. Playback rate.** Spotify provides none (assume 1.0). Browsers report
0.0 when paused and briefly during a seek, while the status still says
"Playing".

- _Rule:_ effective rate = playing ? (rate ?? 1) : 0, and a rate of 0
  freezes the clock.

**J. App names resolve.** The shell's apps folder returns a proper name for
all four app ids, and it can supply their icons for the Phase 4 source pill.
No brand logos need to be bundled.

## What was decided

- **A, B, C, E and F** were adopted as proposed (DECISIONS.md D-015).
- **G** became a scope decision: only Spotify and the installed YouTube Music
  app are supported. Browser tabs are ignored, and the Phase 8 browser
  extension is dropped (D-016).
- **D** is noted for Phase 2. Until then the track key leaves the duration
  out (D-018).
- **H** and **I** are built into the session picker and the clock.
- **J** will be used by the Phase 4 source pill.

`src-tauri/tests/probe_replay.rs` replays an anonymised copy of this
recording through the app's own logic and checks findings A, B, C and E.

## Not covered by this recording

To re-check during the Phase 1 verification with the Debug HUD:

- Spotify seek
- Pause in an Edge tab
- Skipping in the YouTube Music app
- The non-Store Spotify desktop app
