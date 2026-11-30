// Tests for the Glyph layout: the stack, icons, the tape box handing over,
// the ghost icon, long breaks, and that frames don't depend on earlier ones.
import { describe, expect, it } from "vitest";
import { timeSynced } from "../../lyrics/timing";
import type { LrcLine } from "../../lyrics/types";
import { prepareWords } from "../wordTrack";
import { GHOST_OPACITY, glyphFrame, wordIcons } from "./layout";

function entry(startMs: number, text: string): LrcLine {
  return { startMs, text, words: null, endMs: null };
}

const lines = timeSynced(
  [entry(1_000, "the rain falls on my heart"), entry(20_000, "fire in the sky")],
  30_000,
);
const track = prepareWords(lines);
const icons = wordIcons(track);
const words = track.words;
const options = { showIntro: true, reducedMotion: false };
const at = (text: string) => words.findIndex((w) => w.text === text);

describe("glyphFrame", () => {
  it("knows which words have icons", () => {
    expect(icons[at("rain")]).toBe("cloud-rain");
    expect(icons[at("heart")]).toBe("heart");
    expect(icons[at("the")]).toBeNull();
  });

  it("shows the title card before the first word", () => {
    const frame = glyphFrame(track, icons, 0, options);
    expect(frame.intro).toBe(1);
    expect(frame.words).toEqual([]);
  });

  it("stacks the last four words, newest at the bottom in the box", () => {
    const heart = words[at("heart")];
    const frame = glyphFrame(track, icons, heart.start + 500, options);
    expect(frame.words.map((w) => w.text)).toEqual(["heart", "my", "on", "falls"]);
    const [newest, previous] = frame.words;
    expect(newest.y).toBeCloseTo(0, 9);
    expect(newest.box).toBe(1);
    expect(previous.box).toBe(0);
    expect(previous.y).toBeLessThan(newest.y);
    expect(frame.words.at(-1)!.dim).toBe(1);
  });

  it("shows the ghost of the current word's icon", () => {
    // "heart" is held until the next line, so its ghost reaches full strength.
    const heart = words[at("heart")];
    const held = glyphFrame(track, icons, heart.start + 1_000, options);
    expect(held.ghost?.icon).toBe("heart");
    expect(held.ghost?.opacity).toBeCloseTo(GHOST_OPACITY, 6);
    // "rain" is short: its ghost is still fading in when the next word comes.
    const rain = words[at("rain")];
    const arriving = glyphFrame(track, icons, rain.start + 200, options);
    expect(arriving.ghost?.icon).toBe("cloud-rain");
    expect(arriving.ghost!.opacity).toBeLessThan(GHOST_OPACITY);
    const falls = words[at("falls")];
    expect(glyphFrame(track, icons, falls.start + 400, options).ghost).toBeNull();
  });

  it("clears the stack in a long break", () => {
    const gap = lines.find((line) => line.kind === "gap")!;
    const quiet = glyphFrame(track, icons, gap.start + 3_000, options);
    expect(quiet.words).toEqual([]);
    expect(quiet.interlude).toBeGreaterThan(0.4);
    const fire = words[at("fire")];
    const after = glyphFrame(track, icons, fire.start + 400, options);
    expect(after.words.map((w) => w.text)).toEqual(["fire"]);
  });

  it("never depends on earlier frames", () => {
    const times = [words[2].start + 50, 500, words[5].start + 120, words[7].start + 30];
    const direct = times.map((t) => glyphFrame(track, icons, t, options));
    for (const t of [...times].reverse()) glyphFrame(track, icons, t + 11, options);
    expect(times.map((t) => glyphFrame(track, icons, t, options))).toEqual(direct);
  });
});
