// Tests for auto-sync's maths on synthetic songs: a "voice" that follows the
// lyrics with a known offset, buried under steady instruments and drums.
import { describe, expect, it } from "vitest";
import { random01 } from "../engine/hash";
import { timeSynced } from "../lyrics/timing";
import type { Line, LrcLine } from "../lyrics/types";
import { estimateOffset, type AudioFrame } from "./align";

function entry(startMs: number, text: string): LrcLine {
  return { startMs, text, words: null, endMs: null };
}

// Lines with uneven gaps, like a real verse and chorus.
const LINES: Line[] = timeSynced(
  [
    entry(8_000, "Neon rivers run beneath the rain"),
    entry(11_400, "I count the stars to say your name"),
    entry(15_900, "Hold the moment"),
    entry(18_100, "let the city sleep tonight"),
    entry(22_700, "Every secret is a song to keep"),
    entry(26_300, "Silver tides are drifting through the glow"),
    entry(31_800, "Echoes rising"),
    entry(33_600, "from the streets below"),
    entry(37_900, "If the night forgets us I will stay"),
    entry(42_200, "Holding on until the colours fade"),
    entry(47_500, "Neon rivers"),
    entry(49_300, "run beneath the rain again"),
  ],
  60_000,
);

function singingAt(lyricsTime: number): boolean {
  return LINES.some((l) => l.kind === "lyric" && lyricsTime >= l.start && lyricsTime < l.end);
}

/**
 * 10 ms frames for song positions [from, to): the singer follows the lyrics
 * `trueOffset` early (lyrics time = position + trueOffset).
 */
function song(trueOffset: number, voice = 0.5, from = 0, to = 55_000): AudioFrame[] {
  const frames: AudioFrame[] = [];
  for (let pos = from, i = 0; pos < to; pos += 10, i++) {
    const t = pos + trueOffset;
    const singing = singingAt(t);
    const lineStart = LINES.some((l) => Math.abs(t - l.start) < 15);
    const drum = pos % 500 < 20; // a beat every half second
    const noise = random01(i, 1);
    frames.push({
      pos,
      mid: 0.25 + 0.15 * noise + (singing ? voice : 0) + (drum ? 0.3 : 0),
      side: 0.2 + 0.1 * random01(i, 2),
      flux: 0.5 * random01(i, 3) + (drum ? 2 : 0) + (lineStart ? 3 : 0),
    });
  }
  return frames;
}

describe("estimateOffset", () => {
  it("finds lyrics that run late", () => {
    const estimate = estimateOffset(LINES, song(600))!;
    expect(Math.abs(estimate.offsetMs - 600)).toBeLessThanOrEqual(40);
    expect(estimate.confidence).toBeGreaterThan(0.3);
  });

  it("finds lyrics that run early", () => {
    const estimate = estimateOffset(LINES, song(-900))!;
    expect(Math.abs(estimate.offsetMs + 900)).toBeLessThanOrEqual(40);
  });

  it("confirms lyrics that are already right", () => {
    const estimate = estimateOffset(LINES, song(0))!;
    expect(Math.abs(estimate.offsetMs)).toBeLessThanOrEqual(40);
  });

  it("works on a faint voice too", () => {
    const estimate = estimateOffset(LINES, song(1_250, 0.12))!;
    expect(Math.abs(estimate.offsetMs - 1_250)).toBeLessThanOrEqual(60);
  });

  it("waits until enough singing has been heard", () => {
    expect(estimateOffset(LINES, song(600, 0.5, 0, 14_000))).toBeNull();
  });

  it("isn't confident when there's no voice to follow", () => {
    const estimate = estimateOffset(LINES, song(600, 0));
    expect(estimate === null || estimate.confidence < 0.3).toBe(true);
  });
});
