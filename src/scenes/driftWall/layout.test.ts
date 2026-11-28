// Tests for the Drift Wall layout: the stack at any time, breaks, dense
// lyrics, long words, reduced motion, and that a frame never depends on
// earlier ones (seek safety).
import { describe, expect, it } from "vitest";
import { timeSynced } from "../../lyrics/timing";
import type { LrcLine } from "../../lyrics/types";
import {
  GAP_FADE_MS,
  GAP_HOLD_MS,
  prepareWall,
  wallFrame,
  ZIG_EM,
  zigzag,
  type WallOptions,
} from "./layout";

const measure = (text: string) => text.length * 0.55;
const options: WallOptions = { showIntro: true, reducedMotion: false, maxWidth: 12 };

function entry(startMs: number, text: string): LrcLine {
  return { startMs, text, words: null, endMs: null };
}

// Line 1 (5 words), line 2 (3 words), a long break, line 3 (3 words).
const lines = timeSynced(
  [
    entry(1_000, "Streetlights hum when you walk"),
    entry(4_000, "under neon rain"),
    entry(20_000, "after the break"),
  ],
  30_000,
);
const track = prepareWall(lines, measure);
const words = track.words;

describe("prepareWall", () => {
  it("lists every word in order with its successor's start", () => {
    expect(words.map((w) => w.text).join(" ")).toBe(
      "Streetlights hum when you walk under neon rain after the break",
    );
    words.forEach((word, i) => {
      expect(word.key).toBe(i);
      expect(word.next).toBe(words[i + 1]?.start ?? Infinity);
      expect(word.size).toBeGreaterThanOrEqual(0.8);
      expect(word.size).toBeLessThanOrEqual(1.6);
    });
    expect(lines.some((line) => line.kind === "gap")).toBe(true);
  });
});

describe("wallFrame", () => {
  it("shows the title card before the first word", () => {
    expect(wallFrame(track, 0, options)).toEqual({ words: [], intro: 1, interlude: 0 });
    expect(wallFrame(track, words[0].start - 50, options).intro).toBe(0);
    expect(wallFrame(track, 0, { ...options, showIntro: false }).intro).toBe(0);
  });

  it("lands a word from the right and in front of the wall", () => {
    const [landing] = wallFrame(track, words[0].start + 20, options).words;
    expect(landing.key).toBe(0);
    expect(landing.x).toBeGreaterThan(zigzag(0) + 1);
    expect(landing.z).toBeGreaterThan(0.5);
    expect(landing.opacity).toBeLessThan(1);

    const [settled] = wallFrame(track, words[0].start + 450, options).words;
    expect(settled.x).toBeCloseTo(zigzag(0), 9);
    expect(settled.y).toBeCloseTo(0, 9);
    expect(settled.z).toBeCloseTo(0, 9);
    expect(settled.opacity).toBe(1);
    expect(settled.label).toBe(1);
  });

  it("stacks older words above the newest, which wears the label", () => {
    const frame = wallFrame(track, words[4].start + 450, options);
    expect(frame.words.map((w) => w.key)).toEqual([4, 3, 2, 1, 0]);
    const [newest, previous, older] = frame.words;
    expect(newest.y).toBeCloseTo(0, 9);
    expect(newest.label).toBe(1);
    expect(previous.label).toBe(0);
    expect(previous.dim).toBe(0); // still white, one word on
    expect(older.dim).toBe(1); // secondary after that
    for (let i = 1; i < frame.words.length; i++) {
      expect(frame.words[i].y).toBeLessThan(frame.words[i - 1].y);
    }
  });

  it("keeps about the last six words", () => {
    const frame = wallFrame(track, words[7].start + 450, options);
    expect(frame.words.length).toBeLessThanOrEqual(6);
    expect(Math.min(...frame.words.map((w) => w.key))).toBeGreaterThanOrEqual(2);
  });

  it("clears the wall in a long break and shows the interlude mark", () => {
    const gap = lines.find((line) => line.kind === "gap")!;
    const holding = wallFrame(track, gap.start + 100, options);
    expect(holding.words.length).toBeGreaterThan(0);
    const cleared = wallFrame(track, gap.start + GAP_HOLD_MS + GAP_FADE_MS + 1_500, options);
    expect(cleared.words).toEqual([]);
    expect(cleared.interlude).toBeGreaterThan(0.3);
    expect(wallFrame(track, gap.end - 200, options).interlude).toBe(0);

    const after = wallFrame(track, words[8].start + 450, options);
    expect(after.words.map((w) => w.key)).toEqual([8]);
    expect(after.interlude).toBe(0);
  });

  it("never depends on earlier frames", () => {
    const times = [words[2].start + 100, words[9].start + 30, 2_000, words[6].start + 210];
    const direct = times.map((t) => wallFrame(track, t, options));
    // Same times, visited in a different order and with seeks in between.
    for (const t of [...times].reverse()) wallFrame(track, t + 37, options);
    expect(times.map((t) => wallFrame(track, t, options))).toEqual(direct);
  });

  it("stays readable when words come faster than they can land", () => {
    const fast = prepareWall(timeSynced([entry(0, "a b c d e f g h i j k l")], 1_000), measure);
    for (let t = 0; t <= 1_500; t += 16) {
      const frame = wallFrame(fast, t, options);
      expect(frame.words.length).toBeLessThanOrEqual(9);
      for (const word of frame.words) {
        for (const value of [word.x, word.y, word.z, word.opacity, word.label, word.dim]) {
          expect(Number.isFinite(value)).toBe(true);
        }
      }
      for (let i = 1; i < frame.words.length; i++) {
        expect(frame.words[i].y).toBeLessThan(frame.words[i - 1].y);
      }
    }
  });

  it("shrinks words that are too wide", () => {
    const wide = prepareWall(
      timeSynced([entry(0, "Supercalifragilisticexpialidocious")], 5_000),
      measure,
    );
    const [word] = wallFrame(wide, 1_000, { ...options, maxWidth: 6 }).words;
    expect(word.size * wide.words[0].width).toBeCloseTo(6, 6);
  });

  it("only fades with reduced motion", () => {
    const [word] = wallFrame(track, words[0].start + 40, { ...options, reducedMotion: true }).words;
    expect(word.x).toBe(zigzag(0));
    expect(word.y).toBe(0);
    expect(word.z).toBe(0);
    expect(word.opacity).toBeGreaterThan(0);
    expect(word.opacity).toBeLessThan(1);
  });
});

describe("zigzag", () => {
  it("alternates sides within its range", () => {
    for (let key = 0; key < 50; key++) {
      const x = zigzag(key);
      expect(Math.abs(x)).toBeLessThanOrEqual(ZIG_EM);
      if (key % 2 === 0) expect(x).toBeLessThanOrEqual(0);
      else expect(x).toBeGreaterThanOrEqual(0);
    }
  });
});
