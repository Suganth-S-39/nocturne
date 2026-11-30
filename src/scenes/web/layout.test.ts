// Tests for the Web layout: one spoke per word clockwise from the top, rings
// spun as words arrive, labels inside the window and clear of each other,
// each word lit as it's sung, the spider arriving at each node as its word
// starts, and frames that don't depend on earlier ones.
import { describe, expect, it } from "vitest";
import { ANTICIPATION_MS, timeSynced } from "../../lyrics/timing";
import type { LrcLine } from "../../lyrics/types";
import { prepareWords } from "../wordTrack";
import {
  LABEL_GAP,
  LEAVE_MS,
  MIN_SPOKES,
  RINGS,
  WALK_MS,
  labelBox,
  labelWidth,
  messageLayout,
  spiderAt,
  webFrame,
  webLayout,
  type WebGroup,
  type WebSize,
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
const size = (width: number, height: number, fontPx = 24): WebSize => ({
  width,
  height,
  fontPx,
  measure: (text, bold) => text.length * fontPx * (bold ? 0.6 : 0.55),
});
const screen = size(1200, 800);
const title = { text: "Neon Rivers", sub: "Nocturne demo" };
const layout = webLayout(track, title, screen);
const options = { reducedMotion: false };
const sizes = [size(1200, 800), size(800, 600, 30), size(700, 900, 48), size(1280, 480, 40)];
const where = (s: WebSize) => `(${s.width}×${s.height}, ${s.fontPx}px)`;
const webs = (l = layout) => l.groups.filter((g) => g.kind === "line");
const boxesOf = (group: WebGroup, s: WebSize) =>
  group.nodes.map((node) =>
    labelBox(node.label, labelWidth(node.text, "", s, group.scale), 1.2 * s.fontPx * group.scale),
  );

describe("webLayout", () => {
  it("spins one spoke per word, clockwise from the top, padding short lines", () => {
    expect(webs().flatMap((g) => g.nodes.map((n) => n.text))).toEqual(
      track.words.map((w) => w.text),
    );
    for (const group of webs()) {
      expect(group.spokes).toHaveLength(Math.max(group.nodes.length, MIN_SPOKES));
      expect(group.spokes.filter((s) => s.node).map((s) => s.node!.text)).toEqual(
        group.nodes.map((n) => n.text),
      );
      // The first spoke points straight up; the rest go round clockwise.
      const angles = group.spokes.map((s) => Math.atan2(s.y2 - s.y1, s.x2 - s.x1));
      expect(angles[0]).toBeCloseTo(-Math.PI / 2, 6);
      const turned = angles.map((a) => (a + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI));
      for (let i = 1; i < turned.length; i++) expect(turned[i]).toBeGreaterThan(turned[i - 1]);
    }
  });

  it("joins neighbouring spokes with rings, closing back to the first", () => {
    for (const group of webs()) {
      const m = group.spokes.length;
      expect(group.chords).toHaveLength(m * RINGS.length);
      // The last spoke's rings run back to the first spoke.
      const closing = group.chords.slice((m - 1) * RINGS.length);
      const first = group.spokes[0];
      const last = group.spokes[m - 1];
      for (const chord of closing) {
        const toFirst = Math.atan2(chord.y2 - first.y1, chord.x2 - first.x1);
        expect(toFirst).toBeCloseTo(-Math.PI / 2, 6);
        expect(chord.start).toBe(Math.max(first.start, last.start));
      }
    }
  });

  it("keeps the web within 45 % of the window's smaller side", () => {
    for (const s of sizes) {
      for (const group of webs(webLayout(track, title, s))) {
        expect(group.radius * 2).toBeLessThanOrEqual(Math.min(s.width, s.height) * 0.45 + 0.01);
      }
    }
  });

  it("keeps every label inside the window and clear of the others", () => {
    for (const s of sizes) {
      for (const group of webs(webLayout(track, title, s))) {
        const boxes = boxesOf(group, s);
        boxes.forEach((box, i) => {
          const what = `${group.nodes[i].text} ${where(s)}`;
          expect(box.x0, what).toBeGreaterThanOrEqual(0);
          expect(box.x1, what).toBeLessThanOrEqual(s.width);
          expect(box.y0, what).toBeGreaterThanOrEqual(0);
          expect(box.y1, what).toBeLessThanOrEqual(s.height);
          for (const other of boxes.slice(i + 1)) {
            const apart =
              box.x1 <= other.x0 || other.x1 <= box.x0 || box.y1 <= other.y0 || other.y1 <= box.y0;
            expect(apart, what).toBe(true);
          }
        });
      }
    }
  });

  it("puts each label just beyond its node, pointing outward", () => {
    for (const group of webs()) {
      for (const node of group.nodes) {
        const out = Math.hypot(node.label.x - group.hub.x, node.label.y - group.hub.y);
        const at = Math.hypot(node.x - group.hub.x, node.y - group.hub.y);
        expect(out - at).toBeCloseTo(LABEL_GAP * screen.fontPx * group.scale, 3);
      }
    }
  });
});

describe("webFrame", () => {
  const nodeState = (t: number, id: number) =>
    webFrame(layout, t, options)
      .webs.flatMap((w) => w.nodes)
      .find((n) => n.node.id === id);

  it("has every word fully shown and lit by the time it's sung, its spoke spun", () => {
    for (const node of webs().flatMap((g) => g.nodes)) {
      const t = node.start + ANTICIPATION_MS;
      const state = nodeState(t, node.id);
      expect(state, node.text).toBeDefined();
      expect(state!.show, node.text).toBeGreaterThan(0.95);
      if (node.until - node.start >= 160) expect(state!.active, node.text).toBe(1);
      const spoke = webFrame(layout, t, options)
        .webs.flatMap((w) => w.spokes)
        .find((s) => s.spoke.node?.id === node.id);
      expect(spoke!.grow, node.text).toBeGreaterThan(0.95);
    }
  });

  it("brings the spider to each node just as its word starts", () => {
    for (const group of webs()) {
      for (const node of group.nodes) {
        const at = spiderAt(layout, node.start);
        expect(at.x, node.text).toBeCloseTo(node.rest.x, 6);
        expect(at.y, node.text).toBeCloseTo(node.rest.y, 6);
        // It rests on the spoke, just inside the node, clear of the word.
        const toHub = Math.hypot(at.x - group.hub.x, at.y - group.hub.y);
        const nodeOut = Math.hypot(node.x - group.hub.x, node.y - group.hub.y);
        expect(nodeOut - toHub, node.text).toBeCloseTo(1.3 * 0.55 * screen.fontPx, 3);
        // Before setting off it's still where it last stopped (a node, or the
        // hub after a long break).
        const k = layout.walk.findIndex((key) => key.start === node.start && key.x === node.rest.x);
        const before = layout.walk[k - 1];
        if (before && node.start - before.start > WALK_MS * 2) {
          const waiting = spiderAt(layout, node.start - WALK_MS - 5);
          expect([waiting.x, waiting.y], node.text).toEqual([before.x, before.y]);
        }
      }
    }
  });

  it("rests clear of the word it's waiting by", () => {
    for (const s of sizes) {
      for (const group of webs(webLayout(track, title, s))) {
        const boxes = boxesOf(group, s);
        group.nodes.forEach((node, i) => {
          const box = boxes[i];
          // Nearest point of the label to the spider's middle.
          const nx = Math.max(box.x0, Math.min(node.rest.x, box.x1));
          const ny = Math.max(box.y0, Math.min(node.rest.y, box.y1));
          const reach = 1.4 * 0.55 * s.fontPx; // its legs' span from the middle
          expect(
            Math.hypot(nx - node.rest.x, ny - node.rest.y),
            `${node.text} ${where(s)}`,
          ).toBeGreaterThan(reach * 0.9);
        });
      }
    }
  });

  it("faces the way it walks, and only moves its legs while walking", () => {
    const [a, b] = webs()[0].nodes;
    const mid = spiderAt(layout, b.start - WALK_MS / 2);
    expect(mid.angle).toBeCloseTo(Math.atan2(b.rest.y - a.rest.y, b.rest.x - a.rest.x), 6);
    const resting = [spiderAt(layout, b.start + 10), spiderAt(layout, b.start + 60)];
    expect(resting[0].phase).toBe(resting[1].phase);
    const walking = [spiderAt(layout, b.start - 100), spiderAt(layout, b.start - 50)];
    expect(walking[1].phase).toBeGreaterThan(walking[0].phase);
  });

  it("fades the old web as the next line starts", () => {
    const next = lines[1];
    const mid = webFrame(layout, next.start + LEAVE_MS / 2, options);
    expect(mid.webs.map((w) => w.group.line)).toEqual([0, 1]);
    expect(mid.webs[0].opacity).toBeGreaterThan(0);
    expect(mid.webs[0].opacity).toBeLessThan(1);
    const after = webFrame(layout, next.start + LEAVE_MS + 10, options);
    expect(after.webs.map((w) => w.group.line)).toEqual([1]);
  });

  it("waits at the hub with a ♪ in a long break", () => {
    const gap = lines.find((l) => l.kind === "gap")!;
    const frame = webFrame(layout, gap.start + 2_000, options);
    expect(frame.webs.map((w) => w.group.kind)).toEqual(["hub"]);
    expect(frame.webs[0].group.texts.map((x) => x.text)).toEqual(["♪"]);
    expect([frame.spider.x, frame.spider.y]).toEqual([
      frame.webs[0].group.hub.x,
      frame.webs[0].group.hub.y,
    ]);
  });

  it("shows the title at the hub before the first line, and a message without lyrics", () => {
    const intro = webFrame(layout, 500, options);
    expect(intro.webs.flatMap((w) => w.group.texts.map((x) => x.text))).toEqual(["Neon Rivers"]);
    const message = { text: "No lyrics found", sub: "Try another song" };
    for (const s of sizes) {
      const frame = webFrame(messageLayout(title, message, s), 12_345, options);
      const texts = frame.webs.flatMap((w) => w.group.texts);
      expect(texts.map((x) => x.text)).toEqual(["Neon Rivers", "No lyrics found"]);
      for (const text of texts) {
        const box = labelBox(text.label, labelWidth(text.text, text.sub, s), 2.1 * s.fontPx);
        expect(box.x0).toBeGreaterThanOrEqual(0);
        expect(box.x1).toBeLessThanOrEqual(s.width);
        expect(box.y0).toBeGreaterThanOrEqual(0);
        expect(box.y1).toBeLessThanOrEqual(s.height);
      }
    }
  });

  it("never depends on earlier frames", () => {
    const times = [9_000, 100, 21_500, 4_200, 28_700];
    const direct = times.map((t) => webFrame(layout, t, options));
    for (const t of [...times].reverse()) webFrame(layout, t + 17, options);
    expect(times.map((t) => webFrame(layout, t, options))).toEqual(direct);
  });
});
