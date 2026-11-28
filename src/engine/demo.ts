// Demo lyrics (PROMPT.md §17, original) shown while nothing is playing,
// looped forever. The loop time is a pure function of the clock, like any
// song time.

import { timeSynced } from "../lyrics/timing";
import type { LrcLine, LyricsDoc } from "../lyrics/types";

export const DEMO_LINES = [
  "Neon rivers run beneath the rain",
  "I count the stars to say your name",
  "Hold the moment, let the city sleep",
  "Every secret is a song to keep",
];

const LINE_STARTS = [2_000, 6_200, 10_500, 14_800];
export const DEMO_LOOP_MS = 26_000;

/** The demo as a timed document, like real lyrics. */
export function demoDoc(): LyricsDoc {
  const entries: LrcLine[] = DEMO_LINES.map((text, i) => ({
    startMs: LINE_STARTS[i],
    text,
    words: null,
    endMs: null,
  }));
  const lines = timeSynced(entries, null);
  // An instrumental break (≥ 5 s) after the last line, then the loop starts over.
  const last = lines[lines.length - 1];
  lines.push({ start: last.end, end: DEMO_LOOP_MS, text: "", words: [], kind: "gap" });
  return {
    trackKey: "demo",
    lyricsKey: "demo",
    synced: true,
    wordTiming: "estimated",
    offsetMs: 0,
    lines,
    source: "local",
  };
}

/** Where the demo loop is at `nowMs`, if it started at `epochMs`. */
export function demoTime(nowMs: number, epochMs: number): number {
  const elapsed = nowMs - epochMs;
  return ((elapsed % DEMO_LOOP_MS) + DEMO_LOOP_MS) % DEMO_LOOP_MS;
}
