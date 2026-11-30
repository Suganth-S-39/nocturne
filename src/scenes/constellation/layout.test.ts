// Tests for the Constellation layout: every word becomes a star of its line's
// constellation, inside the window, labels apart, lines neither crossing nor
// striking through words; each word is lit as it's sung; old constellations
// drift away; and frames don't depend on earlier ones.
import { describe, expect, it } from "vitest";
import { ANTICIPATION_MS, timeSynced } from "../../lyrics/timing";
import type { LrcLine } from "../../lyrics/types";
import { prepareWords } from "../wordTrack";
import {
  LEAVE_MS,
  boxesOverlap,
  constellationFrame,
  constellationLayout,
  labelBox,
  labelWidth,
  messageLayout,
  placeAll,
  scaledSize,
  segmentHitsBox,
  segmentsCross,
  starBox,
  type ConstellationLayout,
  type ConstellationSize,
  type Group,
  type Star,
} from "./layout";

function entry(startMs: number, text: string): LrcLine {
  return { startMs, text, words: null, endMs: null };
}

const lines = timeSynced(
  [
    entry(2_000, "Silver fire on the water"),
    entry(5_000, "gold in the rain tonight"),
    entry(8_000, "we run"),
    // A long break (over 5 s) before the next line.
    entry(20_000, "Every secret is a song for the city lights to keep alive tonight"),
    entry(26_000, "home"),
    // Rap-fast: ten words in 1.4 s.
    entry(28_000, "tick tock fast talk block to block we never stop"),
    entry(29_400, "done"),
  ],
  36_000,
);
const track = prepareWords(lines);
const size = (width: number, height: number, fontPx = 24): ConstellationSize => ({
  width,
  height,
  fontPx,
  measure: (text, bold) => text.length * fontPx * (bold ? 0.6 : 0.55),
});
const screen = size(1200, 800);
const title = { text: "Neon Rivers", sub: "Nocturne demo" };
const layout = placeAll(constellationLayout(track, title, screen));
const options = { reducedMotion: false };
const sizes = [size(1200, 800), size(800, 600, 30), size(700, 900, 48), size(1280, 480, 40)];
const where = (s: ConstellationSize) => `(${s.width}×${s.height}, ${s.fontPx}px)`;

const boxOf = (star: Star, s: ConstellationSize) =>
  labelBox(star, labelWidth(star.text, star.sub, s), star.sub !== "", s, star.above);
/** The size a group is drawn at (long lines may be a little smaller). */
const at = (group: Group, s: ConstellationSize) => scaledSize(s, group.scale);
const lyricGroups = (l: ConstellationLayout) => l.groups.filter((g) => g.traced);

describe("constellationLayout", () => {
  it("makes each line a constellation of its words: title first, ♪ in the long break", () => {
    expect(layout.groups[0].stars.map((s) => [s.kind, s.text])).toEqual([["title", "Neon Rivers"]]);
    const words = lyricGroups(layout).flatMap((g) => g.stars.map((s) => s.text));
    expect(words).toEqual(track.words.map((w) => w.text));
    const gap = lines.findIndex((l) => l.kind === "gap");
    const note = layout.groups.find((g) => g.line === gap);
    expect(note?.stars.map((s) => s.text)).toEqual(["♪"]);
    // In time order, each leaving as the next begins.
    for (let i = 1; i < layout.groups.length; i++) {
      expect(layout.groups[i].start).toBeGreaterThanOrEqual(layout.groups[i - 1].start);
      expect(layout.groups[i - 1].leave).toBe(layout.groups[i].start);
    }
  });

  it("has no title star in demo mode", () => {
    const demo = constellationLayout(track, null, screen);
    expect(demo.groups.some((g) => g.stars.some((s) => s.kind === "title"))).toBe(false);
  });

  it("keeps every star and label inside the window", () => {
    for (const s of sizes) {
      for (const group of placeAll(constellationLayout(track, title, s)).groups) {
        for (const star of group.stars) {
          for (const box of [starBox(star, at(group, s)), boxOf(star, at(group, s))]) {
            expect(box.x0, `${star.text} ${where(s)}`).toBeGreaterThanOrEqual(0);
            expect(box.x1, `${star.text} ${where(s)}`).toBeLessThanOrEqual(s.width);
            expect(box.y0, `${star.text} ${where(s)}`).toBeGreaterThanOrEqual(0);
            expect(box.y1, `${star.text} ${where(s)}`).toBeLessThanOrEqual(s.height);
          }
        }
      }
    }
  });

  it("keeps labels apart, and off other stars", () => {
    for (const s of sizes) {
      for (const group of lyricGroups(placeAll(constellationLayout(track, title, s)))) {
        const { stars } = group;
        const g = at(group, s);
        for (let i = 0; i < stars.length; i++) {
          for (let j = 0; j < stars.length; j++) {
            if (i === j) continue;
            const label = boxOf(stars[i], g);
            const what = `${stars[i].text} / ${stars[j].text} ${where(s)}`;
            if (j > i) expect(boxesOverlap(label, boxOf(stars[j], g)), what).toBe(false);
            expect(boxesOverlap(label, starBox(stars[j], g)), what).toBe(false);
          }
        }
      }
    }
  });

  it("doesn't cross its own lines or draw a line through a word", () => {
    for (const s of sizes) {
      for (const group of lyricGroups(placeAll(constellationLayout(track, title, s)))) {
        const { stars } = group;
        for (let i = 1; i < stars.length; i++) {
          const a = stars[i - 1];
          const b = stars[i];
          for (let j = 1; j < i - 1; j++) {
            expect(
              segmentsCross(stars[j - 1], stars[j], a, b),
              `${a.text}→${b.text} ${where(s)}`,
            ).toBe(false);
          }
          for (const other of stars) {
            expect(
              segmentHitsBox(a, b, boxOf(other, at(group, s))),
              `${a.text}→${b.text} through ${other.text} ${where(s)}`,
            ).toBe(false);
          }
        }
      }
    }
  });
});

describe("constellationFrame", () => {
  const starState = (t: number, id: number) =>
    constellationFrame(layout, t, options)
      .groups.flatMap((g) => g.stars)
      .find((s) => s.star.id === id);

  it("has every word fully shown and lit by the time it's sung", () => {
    for (const star of lyricGroups(layout).flatMap((g) => g.stars)) {
      const state = starState(star.start + ANTICIPATION_MS, star.id);
      expect(state, star.text).toBeDefined();
      expect(state!.show, star.text).toBeGreaterThan(0.95);
      expect(state!.trace, star.text).toBeGreaterThan(0.95);
      if (star.until - star.start >= 160) expect(state!.active, star.text).toBe(1);
    }
  });

  it("adds a word's star (and the line to it) only once the word starts", () => {
    const star = lyricGroups(layout)[0].stars[2];
    expect(starState(star.start - 5, star.id)).toBeUndefined();
    expect(starState(star.start + 40, star.id)!.trace).toBeGreaterThan(0.4);
  });

  it("lights one star at a time, even on the fast line", () => {
    const fast = lines.findIndex((l) => l.text.startsWith("tick"));
    let two = 0;
    let samples = 0;
    for (let t = lines[fast].start; t < lines[fast].end; t += 10) {
      const lit = constellationFrame(layout, t, options)
        .groups.flatMap((g) => g.stars)
        .filter((s) => s.active >= 0.5);
      expect(lit.length, `at ${t}`).toBeLessThanOrEqual(2);
      if (lit.length === 2) two += 1;
      samples += 1;
    }
    expect(two / samples).toBeLessThan(0.6);
  });

  it("lets the old constellation fade and drift away as the next line starts", () => {
    const next = lines[1];
    const leaving = constellationFrame(layout, next.start + LEAVE_MS / 2, options);
    expect(leaving.groups.map((g) => g.group.line)).toEqual([0, 1]);
    const old = leaving.groups[0];
    expect(old.opacity).toBeGreaterThan(0);
    expect(old.opacity).toBeLessThan(1);
    expect(Math.hypot(old.dx, old.dy)).toBeGreaterThan(0);
    expect(old.scale).toBeLessThan(1);
    const after = constellationFrame(layout, next.start + LEAVE_MS + 10, options);
    expect(after.groups.map((g) => g.group.line)).toEqual([1]);
    expect(after.groups[0].opacity).toBe(1);
  });

  it("only fades (no drifting) with reduced motion", () => {
    const next = lines[1];
    const old = constellationFrame(layout, next.start + LEAVE_MS / 2, { reducedMotion: true })
      .groups[0];
    expect([old.dx, old.dy, old.scale]).toEqual([0, 0, 1]);
    expect(old.opacity).toBeLessThan(1);
  });

  it("shows the title before the first line, and a lone ♪ in the long break", () => {
    const intro = constellationFrame(layout, 500, options);
    expect(intro.groups.flatMap((g) => g.stars.map((s) => [s.star.text, s.active]))).toEqual([
      ["Neon Rivers", 1],
    ]);
    const gap = lines.find((l) => l.kind === "gap")!;
    const inBreak = constellationFrame(layout, gap.start + LEAVE_MS + 1_500, options);
    expect(inBreak.groups.flatMap((g) => g.stars.map((s) => s.star.text))).toEqual(["♪"]);
  });

  it("shows a message beside the title, both lit, inside the window", () => {
    const message = { text: "No lyrics found", sub: "Try another song" };
    for (const s of sizes) {
      const frame = constellationFrame(messageLayout(title, message, s), 12_345, options);
      const stars = frame.groups.flatMap((g) => g.stars);
      expect(stars.map((x) => [x.star.text, x.active])).toEqual([
        ["Neon Rivers", 1],
        ["No lyrics found", 1],
      ]);
      const boxes = stars.map((x) => boxOf(x.star, s));
      expect(boxesOverlap(boxes[0], boxes[1])).toBe(false);
      for (const box of boxes) {
        expect(box.x0).toBeGreaterThanOrEqual(0);
        expect(box.x1).toBeLessThanOrEqual(s.width);
        expect(box.y1).toBeLessThanOrEqual(s.height);
      }
    }
  });

  it("places a line the same whenever it's first shown", () => {
    const lazy = constellationLayout(track, title, screen);
    const shown = constellationFrame(lazy, lines[3].start + 3_000, options).groups.at(-1)!.group;
    const eager = layout.groups.find((g) => g.line === shown.line)!;
    const where = (g: Group) => [g.scale, ...g.stars.map((s) => [s.x, s.y, s.above])];
    expect(where(shown)).toEqual(where(eager));
  });

  it("never depends on earlier frames", () => {
    const times = [9_000, 100, 21_500, 4_200, 28_700];
    const direct = times.map((t) => constellationFrame(layout, t, options));
    for (const t of [...times].reverse()) constellationFrame(layout, t + 17, options);
    expect(times.map((t) => constellationFrame(layout, t, options))).toEqual(direct);
  });
});
