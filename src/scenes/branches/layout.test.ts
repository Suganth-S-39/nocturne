// Tests for the Branches layout: the tip keeps time with the words, branches
// alternate, labels on a side never overlap, the view keeps the drawing (and
// each active word) on screen, and frames don't depend on earlier ones.
import { describe, expect, it } from "vitest";
import { ANTICIPATION_MS, timeSynced } from "../../lyrics/timing";
import type { LrcLine } from "../../lyrics/types";
import { prepareWords } from "../wordTrack";
import {
  LABEL_MAX,
  PAST_SCALE,
  branchesFrame,
  branchesLayout,
  curveY,
  labelWidths,
  messageLayout,
  tipAt,
  type BranchesSize,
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
const size = (width: number, height: number, fontPx = 24): BranchesSize => ({
  width,
  height,
  fontPx,
  // Roughly a proportional font: bold a little wider.
  measure: (text, bold) => text.length * fontPx * (bold ? 0.6 : 0.55),
});
const screen = size(1200, 800);
const layout = branchesLayout(track, { text: "Neon Rivers", sub: "Nocturne demo" }, screen);
const words = layout.nodes.filter((n) => n.kind === "word");
const options = { reducedMotion: false };

describe("branchesLayout", () => {
  it("starts with the title, then every word in order, and a ♪ in the long break", () => {
    expect(layout.nodes[0].kind).toBe("title");
    expect(layout.nodes[0].text).toBe("Neon Rivers");
    expect(words.map((n) => n.text)).toEqual(track.words.map((w) => w.text));
    expect(lines.some((l) => l.kind === "gap")).toBe(true);
    const note = layout.nodes.find((n) => n.kind === "note");
    const gap = lines.find((l) => l.kind === "gap")!;
    expect(note?.start).toBeGreaterThanOrEqual(gap.start);
    expect(note?.start).toBeLessThan(gap.end);
    // Left to right in time order.
    for (let i = 1; i < layout.nodes.length; i++) {
      expect(layout.nodes[i].ax).toBeGreaterThan(layout.nodes[i - 1].ax);
      expect(layout.nodes[i].start).toBeGreaterThanOrEqual(layout.nodes[i - 1].start);
    }
  });

  it("has no title node in demo mode", () => {
    const demo = branchesLayout(track, null, screen);
    expect(demo.nodes.some((n) => n.kind === "title")).toBe(false);
  });

  it("alternates branches up and down, each starting on the line", () => {
    layout.nodes.forEach((node, i) => {
      expect(node.up).toBe(i % 2 === 0);
      expect(node.ay).toBeCloseTo(curveY(node.ax, screen), 6);
      expect(node.up ? node.ny < node.ay : node.ny > node.ay).toBe(true);
    });
  });

  it("keeps labels on the same side apart", () => {
    for (const up of [true, false]) {
      const side = layout.nodes.filter((n) => n.up === up);
      for (let i = 1; i < side.length; i++) {
        const a = side[i - 1];
        const b = side[i];
        const room = labelWidths(a.text, a.sub, a.icon, screen).past / 2;
        const need = labelWidths(b.text, b.sub, b.icon, screen).active / 2;
        expect(b.nx - a.nx, `${a.text} → ${b.text}`).toBeGreaterThanOrEqual(room + need);
      }
    }
  });

  it("brings the tip to each branch point just as its word starts", () => {
    for (const node of words) expect(tipAt(layout.keys, node.start)).toBeCloseTo(node.ax, 6);
    // And it only ever moves forward.
    let last = -Infinity;
    for (let t = 0; t < 40_000; t += 50) {
      const x = tipAt(layout.keys, t);
      expect(x).toBeGreaterThanOrEqual(last);
      last = x;
    }
  });
});

describe("branchesFrame", () => {
  it("keeps the tip, and every lit word's label, inside the window", () => {
    const sizes = [size(1200, 800), size(800, 600, 30), size(700, 900, 48), size(1280, 480, 40)];
    for (const s of sizes) {
      const l = branchesLayout(track, { text: "Neon Rivers", sub: "Nocturne demo" }, s);
      const where = `(${s.width}×${s.height}, ${s.fontPx}px)`;
      let checked = 0;
      for (let t = 0; t < 36_000; t += 20) {
        const frame = branchesFrame(l, lines, t, options);
        const tip = frame.tipX - frame.camX;
        expect(tip, `tip at ${t} ${where}`).toBeGreaterThanOrEqual(0);
        expect(tip, `tip at ${t} ${where}`).toBeLessThanOrEqual(s.width);
        for (const { node, show, active } of frame.nodes) {
          if (active < 0.5 || show < 0.5) continue;
          checked += 1;
          const scale = PAST_SCALE + (1 - PAST_SCALE) * active;
          const half = (labelWidths(node.text, node.sub, node.icon, s).active * scale) / 2;
          const x = node.nx - frame.camX;
          expect(x - half, `${node.text} at ${t} ${where}`).toBeGreaterThanOrEqual(0);
          expect(x + half, `${node.text} at ${t} ${where}`).toBeLessThanOrEqual(s.width);
          // Vertically: the label sits beyond its node (gap 0.55 em, 1.15 em a line).
          const tall = s.fontPx * scale * (1.15 + (node.sub ? 0.8 : 0));
          const gap = s.fontPx * 0.55;
          const top = node.up ? node.ny - gap - tall : node.ny + gap;
          expect(top, `${node.text} top ${where}`).toBeGreaterThanOrEqual(0);
          expect(top + tall, `${node.text} bottom ${where}`).toBeLessThanOrEqual(s.height);
        }
      }
      expect(checked).toBeGreaterThan(100);
    }
  });

  it("cuts a very long title short and moves the view to fit it", () => {
    const long = {
      text: "A Remarkably Long Song Title That Goes On (Extended Mix)",
      sub: "Someone",
    };
    const l = branchesLayout(track, long, screen);
    const frame = branchesFrame(l, lines, 0, options);
    const half = labelWidths(long.text, long.sub, null, screen).active / 2;
    expect(half * 2).toBeLessThanOrEqual(screen.width * LABEL_MAX);
    expect(0 - frame.camX - half).toBeGreaterThanOrEqual(0);
  });

  it("grows a word's branch and shows its label together, as the word starts", () => {
    const node = words[3];
    const before = branchesFrame(layout, lines, node.start - 10, options);
    expect(before.nodes.some((n) => n.node.id === node.id)).toBe(false);
    const state = (t: number) =>
      branchesFrame(layout, lines, t, options).nodes.find((n) => n.node.id === node.id)!;
    expect(state(node.start + 40).grow).toBeGreaterThan(0.5);
    expect(state(node.start + 40).show).toBeGreaterThan(0.5);
    expect(state(node.start + 250).grow).toBe(1);
    expect(state(node.start + 250).show).toBe(1);
  });

  it("has every word fully shown and lit by the time it's sung", () => {
    // Lyrics time runs ANTICIPATION_MS ahead of the voice.
    for (const node of words) {
      const sung = branchesFrame(layout, lines, node.start + ANTICIPATION_MS, options);
      const state = sung.nodes.find((n) => n.node.id === node.id)!;
      expect(state.show, node.text).toBeGreaterThan(0.95);
      expect(state.grow, node.text).toBeGreaterThan(0.95);
      if (node.until - node.start >= 160) expect(state.active, node.text).toBe(1);
    }
  });

  it("keeps labels on a side apart at the sizes they have, even when words come fast", () => {
    const width = (state: { node: (typeof layout.nodes)[number]; active: number }) => {
      const w = labelWidths(state.node.text, state.node.sub, state.node.icon, screen);
      return w.past + (w.active - w.past) * state.active;
    };
    for (let t = 0; t < 36_000; t += 20) {
      const shown = branchesFrame(layout, lines, t, options).nodes.filter((n) => n.show > 0);
      for (const up of [true, false]) {
        const side = shown.filter((n) => n.node.up === up);
        for (let i = 1; i < side.length; i++) {
          const gap = side[i].node.nx - side[i - 1].node.nx;
          expect(
            gap,
            `${side[i - 1].node.text} / ${side[i].node.text} at ${t}`,
          ).toBeGreaterThanOrEqual((width(side[i - 1]) + width(side[i])) / 2);
        }
      }
    }
  });

  it("lights at most two words at once, and only while handing over", () => {
    const fast = lines.findIndex((l) => l.text.startsWith("tick"));
    let two = 0;
    let samples = 0;
    for (let t = lines[fast].start; t < lines[fast].end; t += 10) {
      const lit = branchesFrame(layout, lines, t, options).nodes.filter((n) => n.active >= 0.5);
      expect(lit.length, `at ${t}`).toBeLessThanOrEqual(2);
      if (lit.length === 2) two += 1;
      samples += 1;
    }
    expect(two / samples).toBeLessThan(0.6);
  });

  it("makes one word active at a time, dimming the ones before", () => {
    // A word sung long enough for the one before to have dimmed.
    const node = words.find((n, i) => i > 0 && n.until - n.start >= 500)!;
    const frame = branchesFrame(layout, lines, node.until - 20, options);
    const active = frame.nodes.filter((n) => n.active > 0.5).map((n) => n.node.id);
    expect(active).toEqual([node.id]);
    const before = frame.nodes.find((n) => n.node.id === node.id - 1);
    expect(before?.active).toBe(0);
  });

  it("shows the title as the active node before the first word", () => {
    const frame = branchesFrame(layout, lines, 500, options);
    expect(frame.nodes.map((n) => [n.node.kind, n.active])).toEqual([["title", 1]]);
  });

  it("pans to each line as it starts", () => {
    const line = lines[1];
    const settled = branchesFrame(layout, lines, line.start + 1_500, options).camX;
    const starting = branchesFrame(layout, lines, line.start + 1, options).camX;
    const previous = branchesFrame(layout, lines, line.start - 1, options).camX;
    expect(starting).toBeCloseTo(previous, 0);
    expect(settled).toBeGreaterThan(previous);
  });

  it("shows a message beside the title, on a line that's already drawn", () => {
    const title = { text: "Neon Rivers", sub: "Nocturne demo" };
    const message = { text: "No lyrics found", sub: "Try another song" };
    const frame = branchesFrame(messageLayout(title, message, screen), [], 12_345, options);
    expect(frame.nodes.map((n) => [n.node.text, n.node.up, n.active])).toEqual([
      ["Neon Rivers", true, 1],
      ["No lyrics found", false, 1],
    ]);
    expect(frame.tipX - frame.camX).toBeGreaterThan(screen.width * 0.5);
    expect(frame.tipX - frame.camX).toBeLessThan(screen.width);
    // Without a title, the message is the root.
    const alone = branchesFrame(messageLayout(null, message, screen), [], 0, options);
    expect(alone.nodes.map((n) => n.node.ax)).toEqual([0]);
  });

  it("never depends on earlier frames", () => {
    const times = [9_000, 100, 21_500, 4_200, 30_000];
    const direct = times.map((t) => branchesFrame(layout, lines, t, options));
    for (const t of [...times].reverse()) branchesFrame(layout, lines, t + 17, options);
    expect(times.map((t) => branchesFrame(layout, lines, t, options))).toEqual(direct);
  });
});
