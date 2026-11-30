// Tests for the Thread layout: sides (alternating, or by singer), line breaks
// inside bubbles, words shown the moment they're sung, typing dots, and
// everything visible staying inside the window.
import { describe, expect, it } from "vitest";
import { ANTICIPATION_MS, timeSynced } from "../../lyrics/timing";
import type { LrcLine } from "../../lyrics/types";
import {
  BUBBLE_MAX,
  bubbleShapes,
  sidesFor,
  speakerTag,
  threadFrame,
  threadLayout,
  threadMetrics,
  type ThreadSize,
} from "./layout";

function entry(startMs: number, text: string): LrcLine {
  return { startMs, text, words: null, endMs: null };
}

const lines = timeSynced(
  [
    entry(2_000, "Streetlamps hum along the quiet road"),
    entry(5_000, "every window keeps a little light"),
    // A pause before this one: typing dots.
    entry(11_000, "and I am counting all the steps back home tonight"),
    entry(15_000, "home"),
    // A long break (over 5 s) before the last line.
    entry(26_000, "supercalifragilisticexpialidociously long words still fit"),
  ],
  34_000,
);
const size = (width: number, height: number, fontPx = 22): ThreadSize => ({
  width,
  height,
  fontPx,
  measure: (text) => text.length * fontPx * 0.52,
});
const screen = size(1200, 800);
const header = { title: "Neon Rivers", sub: "Nocturne demo" };
const layout = threadLayout(lines, screen, { header });
const options = { reducedMotion: false };
const at = (t: number) => threadFrame(layout, t, options);

describe("sides", () => {
  it("alternates left and right without singer tags", () => {
    expect(layout.bubbles.map((b) => b.side)).toEqual(["in", "out", "in", "out", "in"]);
  });

  it("reads singer tags and keeps them out of the bubble", () => {
    expect(speakerTag("M: I want it all")).toEqual({ name: "m", words: 1 });
    expect(speakerTag("(Female) hold on")).toEqual({ name: "female", words: 1 });
    expect(speakerTag("[Both] tonight we run")).toEqual({ name: "both", words: 1 });
    expect(speakerTag("M:")).toBeNull();
    expect(speakerTag("no tag here")).toBeNull();

    const duet = timeSynced(
      [
        entry(1_000, "M: I walked the city"),
        entry(3_000, "looking for the light"),
        entry(5_000, "F: I heard you calling"),
        entry(7_000, "M: through the night"),
        entry(9_000, "F: hold on"),
      ],
      12_000,
    );
    const sides = sidesFor(duet);
    expect(sides.map((s) => s.side)).toEqual(["in", "in", "out", "in", "out"]);
    const words = threadLayout(duet, screen, { header: null }).bubbles.map((b) => b.words[0]);
    expect(words).toEqual(["I", "looking", "I", "through", "hold"]);
  });

  it("doesn't take a stray colon for a duet", () => {
    const one = timeSynced(
      [entry(1_000, "Love: it's all we need"), entry(3_000, "and more"), entry(5_000, "again")],
      8_000,
    );
    expect(sidesFor(one).map((s) => s.side)).toEqual(["in", "out", "in"]);
  });
});

describe("bubbleShapes", () => {
  it("breaks lines inside the bubble, keeping every word in order", () => {
    for (const s of [screen, size(800, 600, 30), size(700, 900, 48)]) {
      const metrics = threadMetrics(s, true);
      const maxText = metrics.maxBubble - 2 * metrics.padX;
      for (const bubble of threadLayout(lines, s, { header }).bubbles) {
        const last = bubble.shapes[bubble.shapes.length - 1];
        for (const row of last.rows) expect(s.measure(row)).toBeLessThanOrEqual(maxText + 0.01);
        expect(last.rows.join("").replace(/\s/g, "")).toBe(bubble.words.join(""));
        expect(last.width).toBeLessThanOrEqual(metrics.colW * BUBBLE_MAX + 1);
        // Each word only ever adds to the bubble.
        bubble.shapes.forEach((shape, k) => {
          if (k > 0) expect(shape.height).toBeGreaterThanOrEqual(bubble.shapes[k - 1].height);
        });
      }
    }
  });

  it("cuts a word too long for a row into pieces", () => {
    const narrow = size(320, 600, 30);
    const metrics = threadMetrics(narrow, false);
    const shapes = bubbleShapes(["Incomprehensibilities"], [""], narrow, metrics);
    expect(shapes[0].rows.length).toBeGreaterThan(1);
    expect(shapes[0].rows.join("")).toBe("Incomprehensibilities");
  });
});

describe("threadFrame", () => {
  it("shows every word, in a bubble grown to fit, by the time it's sung", () => {
    for (const bubble of layout.bubbles) {
      bubble.times.forEach((time, i) => {
        const item = at(time + ANTICIPATION_MS).find((it) => it.key === `b${bubble.line}`);
        expect(item, bubble.words[i]).toBeDefined();
        expect(item!.shown).toBeGreaterThanOrEqual(i + 1);
        expect(item!.w).toBeCloseTo(bubble.shapes[item!.shown - 1].width, 0);
        expect(item!.opacity, bubble.words[i]).toBeGreaterThan(0.95);
      });
    }
  });

  it("pops the newest word a little larger, then settles it", () => {
    const bubble = layout.bubbles[0];
    const key = `b${bubble.line}`;
    expect(at(bubble.times[2] + 10).find((it) => it.key === key)!.pop).toBeGreaterThan(1.1);
    expect(at(bubble.times[2] + 400).find((it) => it.key === key)!.pop).toBe(1);
  });

  it("holds the next bubble's place with typing dots after a pause", () => {
    const third = layout.bubbles[2];
    expect(third.opens).toBeLessThan(third.start);
    const waiting = at(third.start - 300);
    const dots = waiting.find((it) => it.kind === "typing");
    expect(dots?.side).toBe(third.side);
    const singing = at(third.start + ANTICIPATION_MS);
    expect(singing.some((it) => it.kind === "typing")).toBe(false);
    // Lines that follow straight on get no dots.
    expect(layout.bubbles[1].opens).toBe(layout.bubbles[1].start);
  });

  it("keeps everything that shows inside the window", () => {
    const sizes = [screen, size(800, 600, 30), size(700, 900, 48), size(1280, 480, 40)];
    for (const s of sizes) {
      const l = threadLayout(lines, s, { header });
      const where = `(${s.width}×${s.height}, ${s.fontPx}px)`;
      for (let t = 0; t < 34_000; t += 25) {
        for (const item of threadFrame(l, t, options)) {
          if (item.opacity < 0.05) continue;
          expect(item.x, `${item.key} at ${t} ${where}`).toBeGreaterThanOrEqual(0);
          expect(item.x + item.w, `${item.key} at ${t} ${where}`).toBeLessThanOrEqual(s.width);
          expect(item.y, `${item.key} at ${t} ${where}`).toBeGreaterThanOrEqual(0);
          expect(item.y + item.h, `${item.key} at ${t} ${where}`).toBeLessThanOrEqual(s.height);
        }
      }
    }
  });

  it("stacks bubbles without overlapping once they've arrived", () => {
    const frame = at(layout.bubbles[3].start + 1_000).filter((it) => it.kind !== "header");
    const sorted = [...frame].sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i].y).toBeGreaterThanOrEqual(sorted[i - 1].y + sorted[i - 1].h);
    }
  });

  it("puts the tail on the last bubble of a run", () => {
    const duet = timeSynced(
      [
        entry(1_000, "M: one two"),
        entry(3_000, "three four"),
        entry(5_000, "F: five six"),
        entry(7_000, "M: seven eight"),
      ],
      10_000,
    );
    const l = threadLayout(duet, screen, { header: null });
    const tails = (t: number) =>
      threadFrame(l, t, options)
        .filter((it) => it.kind === "bubble")
        .map((it) => [it.key, it.tail]);
    // Two bubbles on the left: only the newer one has the tail.
    expect(tails(3_500)).toEqual([
      ["b1", true],
      ["b0", false],
    ]);
  });

  it("shows the header, or a note when there are no lyrics", () => {
    expect(at(0).map((it) => it.kind)).toEqual(["header"]);
    const note = threadLayout([], screen, {
      header,
      note: { text: "No lyrics found", sub: "" },
    });
    expect(threadFrame(note, 5_000, options).map((it) => it.kind)).toEqual(["note", "header"]);
  });

  it("never depends on earlier frames", () => {
    const times = [12_000, 300, 27_500, 6_100, 16_000];
    const direct = times.map((t) => at(t));
    for (const t of [...times].reverse()) at(t + 17);
    expect(times.map((t) => at(t))).toEqual(direct);
  });
});
