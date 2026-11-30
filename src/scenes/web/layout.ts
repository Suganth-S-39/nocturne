// Web (PROMPT.md §10.8), the layout half. Each lyric line is spun as an orb
// web: one spoke per word, clockwise from the top (a short line gets a few
// unlabelled spokes too, so it still looks like a web), and rings of thread
// between neighbouring spokes, spun as each word arrives. Each word's node
// sits at the end of its spoke, with its label just beyond it, pointing
// outward. A small spider walks the outer threads from node to node (resting
// just inside each, clear of its word), setting off just early enough to
// arrive as each word starts. When the next line
// starts, the old web fades and the new one is spun in the same place; in a
// long break the web fades and the spider waits at the hub with a ♪.
//
// Each web is fitted to the window: as large as allowed (45 % of the smaller
// side across) while every label stays inside and clear of the others, at a
// smaller label size if a long line needs it.
//
// Pure: webs are laid out once per song and size (webLayout), and every frame
// follows from `t` (webFrame).

import { clamp, easeEnter, easeInOut, lerp, progress } from "../../engine/easing";
import { randomIn } from "../../engine/hash";
import { DIM_MS, HOLD_MS, appearAt, dimBefore, litAt } from "../nodeTiming";
import { lastStartedAt, type WordTrack } from "../wordTrack";

/** Where a web's hub likes to be, as shares of the window. */
export const HUB = { x: 0.42, y: 0.53 };
/** The largest web: this share of the window's smaller side across (radius). */
const RADIUS_MAX = 0.225;
const RADIUS_MIN = 0.1;
/** Lines this short get unlabelled spokes up to this many. */
export const MIN_SPOKES = 5;
/** Spoke ends for alternate words (staggered so labels clear each other). */
const REACH_OUT = 1;
const REACH_IN = 0.86;
const REACH_FRAME = 0.93;
/** The rings, as shares of the web's radius (inside the shortest spoke). */
export const RINGS = [0.24, 0.38, 0.52, 0.66, 0.8];
/** How far a ring's thread sags toward the hub between spokes. */
const SAG = 0.07;
/** Labels: gap from the node, line height, space between, in label sizes (em). */
export const LABEL_GAP = 0.55;
const LABEL_LINE = 1.2;
const LABEL_MARGIN = 0.35;
/** No label is wider than this share of the window. */
export const LABEL_MAX = 0.6;
/** Labels keep this far from the window's edges, and from the top (top bar). */
const EDGE = 0.03;
const TOP = 0.09;
/** Past labels are drawn at this scale. */
export const PAST_SCALE = 0.62;
/** Sizes tried for a line whose labels don't fit at full size. */
const SCALES = [1, 0.85, 0.72, 0.6, 0.5];
/** The spider's size, in label sizes. */
export const SPIDER = 0.55;
/** The spider rests this far inside a node (spider sizes), clear of its label. */
const REST_IN = 1.3;
/** The spider sets off at most this long before it must arrive. */
export const WALK_MS = 250;
/** It reaches the hub this long into a long break. */
const BREAK_WALK_MS = 600;
/** One leg cycle per this many spider sizes walked. */
const STRIDE = 1.6;
/** Rings and unlabelled spokes spin in over this; an old web fades over LEAVE_MS. */
const SPIN_MS = 320;
export const LEAVE_MS = 700;

export interface WebSize {
  width: number;
  height: number;
  /** The lit label's font size, px. */
  fontPx: number;
  /** A label's width in px at fontPx, bold (lit) or not. */
  measure: (text: string, bold: boolean) => number;
}

/** A label: where it's pinned, and which part of it sits on the pin (0, 0.5, 1). */
export interface Pin {
  x: number;
  y: number;
  /** Share of the label's width left of the pin, and of its height above it. */
  ox: number;
  oy: number;
}

export interface WebNode {
  /** Word key. */
  id: number;
  text: string;
  start: number;
  until: number;
  dim: number;
  x: number;
  y: number;
  label: Pin;
  /** Where the spider rests for this word: on the spoke just inside the node. */
  rest: { x: number; y: number };
}

export interface Spoke {
  /** Its place in the web's spokes (clockwise from the top). */
  index: number;
  /** Hub to end. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** When it starts to spin out (its word's start, or the line's). */
  start: number;
  /** The word on it, or null for an unlabelled spoke. */
  node: WebNode | null;
}

export interface Chord {
  /** Its place in the web's rings. */
  index: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  x2: number;
  y2: number;
  /** When both its spokes are there. */
  start: number;
}

/** Text at the hub: the title, a message, or the ♪ of a long break. */
export interface HubText {
  id: number;
  text: string;
  sub: string;
  label: Pin;
}

export interface WebGroup {
  kind: "line" | "hub";
  /** Index into the lyrics' lines; −1 for the title or a message. */
  line: number;
  start: number;
  /** When the next one begins and this one fades. */
  leave: number;
  hub: { x: number; y: number };
  radius: number;
  /** Label size for this web: 1, or smaller for a line that wouldn't fit. */
  scale: number;
  spokes: Spoke[];
  chords: Chord[];
  nodes: WebNode[];
  texts: HubText[];
}

/** The spider arrives at (x, y) at `start`. */
export interface WalkKey {
  start: number;
  x: number;
  y: number;
}

export interface WebLayout {
  size: WebSize;
  groups: WebGroup[];
  walk: WalkKey[];
  /** Distance walked before each key (for the legs' swing). */
  walked: number[];
}

export interface WebState {
  group: WebGroup;
  opacity: number;
  spokes: { spoke: Spoke; grow: number }[];
  chords: { chord: Chord; grow: number }[];
  nodes: { node: WebNode; show: number; active: number }[];
}

export interface SpiderState {
  x: number;
  y: number;
  /** Facing, radians (0 = right, y down). */
  angle: number;
  /** Leg cycle position: whole cycles walked so far. */
  phase: number;
}

export interface WebFrame {
  webs: WebState[];
  spider: SpiderState;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The hub's preferred place for this window. */
export function hubFor(size: WebSize): { x: number; y: number } {
  return { x: size.width * HUB.x, y: size.height * HUB.y };
}

/** Which part of a label sits on its pin, for a spoke pointing at `angle`. */
function anchor(angle: number): { ox: number; oy: number } {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { ox: c > 0.35 ? 0 : c < -0.35 ? 1 : 0.5, oy: s > 0.35 ? 0 : s < -0.35 ? 1 : 0.5 };
}

export function labelBox(pin: Pin, width: number, height: number): Box {
  const x0 = pin.x - pin.ox * width;
  const y0 = pin.y - pin.oy * height;
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}

function overlap(a: Box, b: Box, margin: number): boolean {
  return (
    a.x0 < b.x1 + margin && b.x0 < a.x1 + margin && a.y0 < b.y1 + margin && b.y0 < a.y1 + margin
  );
}

/** A label's width when lit (its widest) at this scale, capped. */
export function labelWidth(text: string, sub: string, size: WebSize, scale = 1): number {
  const subPx = sub ? size.measure(sub, false) * 0.75 : 0;
  return Math.min(size.width * LABEL_MAX, Math.max(size.measure(text, true), subPx) * scale);
}

interface Plan {
  angles: number[];
  /** Which word sits on each spoke (−1 none). */
  wordOf: number[];
  reach: number[];
}

/** Spoke angles (clockwise from the top), which carry words, and how far each reaches. */
function plan(n: number, seed: number): Plan {
  const m = Math.max(n, MIN_SPOKES);
  const wordOf = Array.from({ length: m }, () => -1);
  for (let i = 0; i < n; i++) wordOf[Math.floor((i * m) / n)] = i;
  const step = (2 * Math.PI) / m;
  const angles = wordOf.map(
    (_, j) => -Math.PI / 2 + j * step + (j === 0 ? 0 : randomIn(seed, 10 + j, -0.2, 0.2) * step),
  );
  const reach = wordOf.map((word, j) =>
    word < 0
      ? REACH_FRAME
      : (word % 2 === 0 ? REACH_OUT : REACH_IN) * randomIn(seed, 40 + j, 0.97, 1.03),
  );
  return { angles, wordOf, reach };
}

/**
 * Fits a line's web: the largest radius (and label size) at which every
 * label is inside the window and clear of the others, with the hub as near
 * its preferred place as that allows.
 */
function fitWeb(
  texts: string[],
  seed: number,
  size: WebSize,
): { plan: Plan; hub: { x: number; y: number }; radius: number; scale: number } {
  const { width, height, fontPx } = size;
  const p = plan(texts.length, seed);
  const minSide = Math.min(width, height);
  const rMax = minSide * RADIUS_MAX;
  const rMin = minSide * RADIUS_MIN;
  const want = hubFor(size);
  const area = {
    x0: width * EDGE,
    x1: width * (1 - EDGE),
    y0: height * TOP,
    y1: height * (1 - EDGE),
  };
  for (const scale of SCALES) {
    const px = fontPx * scale;
    const widths = texts.map((text) => labelWidth(text, "", size, scale));
    for (let r = rMax; r >= rMin - 0.5; r -= rMax * 0.05) {
      // Label boxes around a hub at (0, 0).
      const boxes: Box[] = [];
      p.wordOf.forEach((word, j) => {
        if (word < 0) return;
        const a = p.angles[j];
        const out = p.reach[j] * r + LABEL_GAP * px;
        const pin = { x: Math.cos(a) * out, y: Math.sin(a) * out, ...anchor(a) };
        boxes.push(labelBox(pin, widths[word], LABEL_LINE * px));
      });
      const margin = LABEL_MARGIN * px;
      if (boxes.some((a, i) => boxes.some((b, k) => k > i && overlap(a, b, margin)))) continue;
      // The hub positions that keep the web and its labels inside.
      const all = [...boxes, { x0: -r, y0: -r, x1: r, y1: r }];
      const minX = Math.max(...all.map((b) => area.x0 - b.x0));
      const maxX = Math.min(...all.map((b) => area.x1 - b.x1));
      const minY = Math.max(...all.map((b) => area.y0 - b.y0));
      const maxY = Math.min(...all.map((b) => area.y1 - b.y1));
      if (minX <= maxX && minY <= maxY) {
        return {
          plan: p,
          hub: { x: clamp(want.x, minX, maxX), y: clamp(want.y, minY, maxY) },
          radius: r,
          scale,
        };
      }
    }
  }
  return { plan: p, hub: want, radius: rMin, scale: SCALES[SCALES.length - 1] };
}

/** A line's web: spokes, rings and nodes, with when each is spun. */
function lineWeb(
  line: number,
  start: number,
  words: WordTrack["words"],
  track: WordTrack,
  size: WebSize,
): WebGroup {
  const {
    plan: p,
    hub,
    radius,
    scale,
  } = fitWeb(
    words.map((w) => w.text),
    line,
    size,
  );
  const px = size.fontPx * scale;
  const dir = (a: number) => ({ x: Math.cos(a), y: Math.sin(a) });
  const nodes: WebNode[] = [];
  const spokes: Spoke[] = p.angles.map((a, j) => {
    const d = dir(a);
    const r = p.reach[j] * radius;
    const end = { x: hub.x + d.x * r, y: hub.y + d.y * r };
    const word = p.wordOf[j] >= 0 ? words[p.wordOf[j]] : null;
    let node: WebNode | null = null;
    if (word) {
      const out = r + LABEL_GAP * px;
      node = {
        id: word.key,
        text: word.text,
        start: word.start,
        until: Math.min(track.words[word.key + 1]?.start ?? Infinity, word.end + HOLD_MS),
        dim: DIM_MS,
        ...end,
        label: { x: hub.x + d.x * out, y: hub.y + d.y * out, ...anchor(a) },
        rest: {
          x: end.x - d.x * REST_IN * SPIDER * size.fontPx,
          y: end.y - d.y * REST_IN * SPIDER * size.fontPx,
        },
      };
      nodes.push(node);
    }
    return {
      index: j,
      x1: hub.x,
      y1: hub.y,
      x2: end.x,
      y2: end.y,
      start: node ? node.start : start,
      node,
    };
  });
  const chords: Chord[] = [];
  spokes.forEach((spoke, j) => {
    const next = spokes[(j + 1) % spokes.length];
    const a = p.angles[j];
    const b = p.angles[(j + 1) % spokes.length];
    for (const f of RINGS) {
      const r = f * radius;
      const p1 = { x: hub.x + Math.cos(a) * r, y: hub.y + Math.sin(a) * r };
      const p2 = { x: hub.x + Math.cos(b) * r, y: hub.y + Math.sin(b) * r };
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      chords.push({
        index: chords.length,
        x1: p1.x,
        y1: p1.y,
        cx: hub.x + (mid.x - hub.x) * (1 - SAG),
        cy: hub.y + (mid.y - hub.y) * (1 - SAG),
        x2: p2.x,
        y2: p2.y,
        start: Math.max(spoke.start, next.start),
      });
    }
  });
  return {
    kind: "line",
    line,
    start,
    leave: Infinity,
    hub,
    radius,
    scale,
    spokes,
    chords,
    nodes,
    texts: [],
  };
}

/** Text at a hub: one label under the spider, or one above and one under. */
function hubTexts(
  hub: { x: number; y: number },
  above: { text: string; sub: string } | null,
  below: { text: string; sub: string } | null,
  size: WebSize,
): HubText[] {
  const clearance = (SPIDER * 1.3 + LABEL_GAP) * size.fontPx;
  const texts: HubText[] = [];
  if (above) {
    texts.push({ id: -1, ...above, label: { x: hub.x, y: hub.y - clearance, ox: 0.5, oy: 1 } });
  }
  if (below) {
    texts.push({ id: -2, ...below, label: { x: hub.x, y: hub.y + clearance, ox: 0.5, oy: 0 } });
  }
  return texts;
}

function hubGroup(
  line: number,
  start: number,
  hub: { x: number; y: number },
  texts: HubText[],
): WebGroup {
  return {
    kind: "hub",
    line,
    start,
    leave: Infinity,
    hub,
    radius: 0,
    scale: 1,
    spokes: [],
    chords: [],
    nodes: [],
    texts,
  };
}

/** Where the spider walks: each node as its word starts, the hub in long breaks. */
function walkFor(groups: WebGroup[], size: WebSize): { walk: WalkKey[]; walked: number[] } {
  const first = groups[0]?.hub ?? hubFor(size);
  const walk: WalkKey[] = [{ start: -Infinity, x: first.x, y: first.y }];
  for (const group of groups) {
    if (group.kind === "line") {
      for (const node of group.nodes) walk.push({ start: node.start, ...node.rest });
    } else if (Number.isFinite(group.start)) {
      walk.push({ start: group.start + BREAK_WALK_MS, x: group.hub.x, y: group.hub.y });
    }
  }
  const walked = [0];
  for (let i = 1; i < walk.length; i++) {
    walked.push(walked[i - 1] + Math.hypot(walk[i].x - walk[i - 1].x, walk[i].y - walk[i - 1].y));
  }
  return { walk, walked };
}

function finish(size: WebSize, groups: WebGroup[]): WebLayout {
  groups.forEach((group, i) => {
    group.leave = groups[i + 1]?.start ?? Infinity;
  });
  const nodes = groups.flatMap((group) => group.nodes);
  nodes.forEach((node, i) => {
    node.dim = dimBefore(nodes[i + 1]);
  });
  return { size, groups, ...walkFor(groups, size) };
}

/** Lays out a song: the title at the hub (if any), then each line's web and each long break. */
export function webLayout(
  track: WordTrack,
  title: { text: string; sub: string } | null,
  size: WebSize,
): WebLayout {
  const groups: WebGroup[] = [];
  const home = hubFor(size);
  if (title) groups.push(hubGroup(-1, -Infinity, home, hubTexts(home, null, title, size)));
  const byLine = new Map<number, WordTrack["words"]>();
  for (const word of track.words) {
    const list = byLine.get(word.line) ?? [];
    list.push(word);
    byLine.set(word.line, list);
  }
  let breaks = 0;
  track.lines.forEach((line, index) => {
    if (line.kind === "gap") {
      // The spider waits at the last web's hub.
      const hub = groups.at(-1)?.hub ?? home;
      const note: HubText = {
        id: -10 - breaks,
        text: "♪",
        sub: "",
        label: { x: hub.x + (SPIDER * 1.4 + LABEL_GAP) * size.fontPx, y: hub.y, ox: 0, oy: 0.5 },
      };
      groups.push(hubGroup(index, line.start, hub, [note]));
      breaks += 1;
      return;
    }
    const words = byLine.get(index);
    if (!words || words.length === 0) return;
    groups.push(lineWeb(index, Math.min(line.start, words[0].start), words, track, size));
  });
  return finish(size, groups);
}

/** Without lyrics: the spider at the hub, the title above it and the message below. */
export function messageLayout(
  title: { text: string; sub: string } | null,
  message: { text: string; sub: string },
  size: WebSize,
): WebLayout {
  const home = hubFor(size);
  return finish(size, [hubGroup(-1, -Infinity, home, hubTexts(home, title, message, size))]);
}

/** Where the spider is at `t`, which way it faces, and how far its legs have swung. */
export function spiderAt(layout: WebLayout, t: number): SpiderState {
  const { walk, walked, size } = layout;
  const stride = STRIDE * SPIDER * size.fontPx;
  const i = Math.max(0, lastStartedAt(walk, t));
  const here = walk[i];
  const next = walk[i + 1];
  const facing = (a: WalkKey, b: WalkKey) =>
    a.x === b.x && a.y === b.y ? Math.PI / 2 : Math.atan2(b.y - a.y, b.x - a.x);
  const restAngle = i > 0 ? facing(walk[i - 1], here) : Math.PI / 2;
  if (next) {
    const leave = Math.max(
      here.start,
      next.start - Math.min(WALK_MS, (next.start - here.start) * 0.7),
    );
    if (t >= leave) {
      const p = easeInOut(progress(t, leave, next.start - leave));
      const length = walked[i + 1] - walked[i];
      return {
        x: lerp(here.x, next.x, p),
        y: lerp(here.y, next.y, p),
        angle: facing(here, next),
        phase: (walked[i] + length * p) / stride,
      };
    }
  }
  return { x: here.x, y: here.y, angle: restAngle, phase: walked[i] / stride };
}

export function webFrame(
  layout: WebLayout,
  t: number,
  options: { reducedMotion: boolean },
): WebFrame {
  const webs: WebState[] = [];
  const { groups } = layout;
  for (let i = lastStartedAt(groups, t); i >= 0; i--) {
    const group = groups[i];
    const leaving = progress(t, group.leave, LEAVE_MS);
    if (leaving >= 1) break;
    const spin = (start: number) =>
      options.reducedMotion ? (t >= start ? 1 : 0) : easeEnter(progress(t, start, SPIN_MS));
    const spokes = group.spokes
      .filter((spoke) => spoke.start <= t)
      .map((spoke) => ({
        spoke,
        grow: spoke.node ? appearAt(spoke.node, t, options.reducedMotion).grow : spin(spoke.start),
      }));
    const chords = group.chords
      .filter((chord) => chord.start <= t)
      .map((chord) => ({ chord, grow: spin(chord.start) }));
    const nodes = group.nodes
      .filter((node) => node.start <= t)
      .map((node) => ({
        node,
        show: appearAt(node, t, options.reducedMotion).show,
        active: litAt(node, t),
      }));
    webs.push({ group, opacity: 1 - easeInOut(leaving), spokes, chords, nodes });
  }
  return { webs: webs.reverse(), spider: spiderAt(layout, t) };
}
