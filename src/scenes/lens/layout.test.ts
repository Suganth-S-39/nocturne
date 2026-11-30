// Tests for the Lens layout: the stack around the word being sung, the scroll
// and pulse after each word, long breaks, and that frames don't depend on
// earlier ones.
import { describe, expect, it } from "vitest";
import { timeSynced } from "../../lyrics/timing";
import type { LrcLine } from "../../lyrics/types";
import { prepareWords } from "../wordTrack";
import { BASE_STRENGTH, lensFrame, PULSE_STRENGTH, slotsKey } from "./layout";

function entry(startMs: number, text: string): LrcLine {
  return { startMs, text, words: null, endMs: null };
}

const lines = timeSynced(
  [entry(1_000, "like a paper plane"), entry(4_000, "drifting home"), entry(20_000, "again")],
  30_000,
);
const track = prepareWords(lines);
const words = track.words;
const options = { showIntro: true, reducedMotion: false };

describe("lensFrame", () => {
  it("shows the title card before the first word", () => {
    const frame = lensFrame(track, 0, options);
    expect(frame.current).toBe(-1);
    expect(frame.intro).toBe(1);
    expect(frame.slots).toEqual([]);
  });

  it("stacks the neighbours around the word being sung", () => {
    const frame = lensFrame(track, words[2].start + 500, options);
    expect(frame.current).toBe(2);
    expect(frame.slots.map((s) => [s.offset, s.text, s.role])).toEqual([
      [-2, "like", "past"],
      [-1, "a", "past"],
      [0, "paper", "current"],
      [1, "plane", "next"],
      [2, "drifting", "next"],
      [3, "home", "next"],
    ]);
  });

  it("scrolls up a row and pulses as each word starts", () => {
    const start = lensFrame(track, words[1].start + 1, options);
    expect(start.scroll).toBeGreaterThan(0.9);
    const middle = lensFrame(track, words[1].start + 150, options);
    expect(middle.strength).toBeGreaterThan(BASE_STRENGTH + PULSE_STRENGTH * 0.9);
    const settled = lensFrame(track, words[1].start + 320, options);
    expect(settled.scroll).toBe(0);
    expect(settled.strength).toBeCloseTo(BASE_STRENGTH, 6);
  });

  it("holds still with reduced motion", () => {
    const frame = lensFrame(track, words[1].start + 100, { ...options, reducedMotion: true });
    expect(frame.scroll).toBe(0);
    expect(frame.strength).toBe(BASE_STRENGTH);
  });

  it("clears the stack in a long break and shows the ♪", () => {
    const gap = lines.find((line) => line.kind === "gap")!;
    const quiet = lensFrame(track, gap.start + 3_000, options);
    expect(quiet.words).toBe(0);
    expect(quiet.interlude).toBeGreaterThan(0.4);
    // After the break, words from before it aren't in the stack any more.
    const after = lensFrame(track, words[words.length - 1].start + 50, options);
    expect(after.slots.map((s) => s.text)).toEqual(["again"]);
  });

  it("never depends on earlier frames", () => {
    const times = [words[3].start + 40, 500, words[0].start + 200, words[5].start + 10];
    const direct = times.map((t) => lensFrame(track, t, options));
    for (const t of [...times].reverse()) lensFrame(track, t + 13, options);
    expect(times.map((t) => lensFrame(track, t, options))).toEqual(direct);
    expect(slotsKey(direct[0])).toBe(slotsKey(lensFrame(track, times[0], options)));
  });
});
