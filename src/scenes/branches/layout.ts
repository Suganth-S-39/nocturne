// Branches (PROMPT.md §10.7), the layout half. A smooth wavy line draws itself
// left to right; each word grows a thin branch up or down from it
// (alternating, leaning a little at random) that ends in a small node with
// the word as its label. The line's glowing tip reaches each word's branch
// point just as the word starts, so the drawing keeps time with the singing,
// and each new lyric line pans the view left to keep the drawing in sight.
// The song's title is the first node, at the root of the line (not in demo
// mode), and a long instrumental break grows a ♪ node.
//
// Pure: the geometry is built once per song and size (branchesLayout) and
// every frame follows from `t` (branchesFrame).

import { clamp, easeInOut, lerp, progress } from "../../engine/easing";
import { randomIn } from "../../engine/hash";
import { iconFor, type IconId } from "../../glyph/icons";
import type { Line } from "../../lyrics/types";
import { DIM_MS, HOLD_MS, appearAt, dimBefore, litAt } from "../nodeTiming";
import { lastStartedAt, type WordTrack } from "../wordTrack";

/** The main line's middle and its two waves (shares of the height; wavelengths
 * as shares of the width, kept within sane bounds). */
const LINE_Y = 0.5;
const AMP_1 = 0.05;
const AMP_2 = 0.022;
const WAVE_1 = 0.42;
const WAVE_2 = 0.97;
/** Spacing along the line, as shares of the width. */
const STEP = 0.045;
const LINE_STEP = 0.05;
const INTRO_SPAN = 0.3;
const BREAK_SPAN = 0.4;
const END_SPAN = 0.2;
/** Branch height range (share of the height) and lean (share of its height). */
const BRANCH_MIN = 0.1;
const BRANCH_MAX = 0.2;
const LEAN = 0.45;
/** Past labels are drawn at this scale of the active size. */
export const PAST_SCALE = 0.62;
/** Space between labels on the same side, and an icon with its gap, in em. */
const LABEL_MARGIN = 1.4;
export const ICON_EM = 1.3;
/** No label is wider than this share of the window. */
export const LABEL_MAX = 0.7;
/** The newest label's right edge stays inside this share of the width. */
const REACH = 0.95;
/** The root sits this far into the view before the first line (share of width). */
const INTRO_AT = 0.2;
/** The line trails on this long after the last line ends. */
const END_MS = 3000;
/** Each line pans into view over this. (A word's own timing: nodeTiming.ts.) */
const PAN_MS = 700;
/** The tip never gets closer to the right edge than this (share of the width). */
const FOLLOW = 0.82;
/** A line wider than this (share of the width) starts near the left instead of centring. */
const CENTRE_MAX = 0.76;

export interface BranchesSize {
  width: number;
  height: number;
  /** The active label's font size, px. */
  fontPx: number;
  /** A label's width in px at fontPx, bold (the active word) or not. */
  measure: (text: string, bold: boolean) => number;
}

export type NodeKind = "word" | "title" | "note";

export interface BranchNode {
  /** Word key; −1 the title; −2 − i the ♪ of the i-th long break. */
  id: number;
  kind: NodeKind;
  text: string;
  /** A second, smaller line: the artist under the title, or a message's hint. */
  sub: string;
  icon: IconId | null;
  /** When the tip reaches its branch point and the branch grows. */
  start: number;
  /** When it stops being the active node. */
  until: number;
  /** How long it takes to dim after `until`: quicker when words come fast. */
  dim: number;
  up: boolean;
  /** Branch point on the line, the bend of the branch, and the node. */
  ax: number;
  ay: number;
  cx: number;
  cy: number;
  nx: number;
  ny: number;
}

export interface BranchesLayout {
  size: BranchesSize;
  /** In time order, which is also left to right. */
  nodes: BranchNode[];
  /** Where the tip is when (ascending in both). */
  keys: { start: number; x: number }[];
  /** How far right the newest label reaches, when (ascending in both). */
  reach: { start: number; x: number }[];
  /** The view's left edge before the first line: the root, and its label, in view. */
  intro: number;
  /** For each lyrics line: the stretch of the line its nodes use (null: none). */
  spans: ({ x0: number; x1: number } | null)[];
}

export interface NodeState {
  node: BranchNode;
  /** 0 → 1 as the branch draws out to the node. */
  grow: number;
  /** 0 → 1 as the node and label appear. */
  show: number;
  /** 1 while it's the active node, easing to 0 after. */
  active: number;
}

export interface BranchesFrame {
  /** The view's left edge, in line coordinates. */
  camX: number;
  tipX: number;
  tipY: number;
  /** Nodes in or near the view, left to right. */
  nodes: NodeState[];
}

/** Height of the main line at `x`. */
export function curveY(x: number, size: { width: number; height: number }): number {
  const unit = clamp(size.width, 480, 2400);
  const h = size.height;
  return (
    h * LINE_Y +
    h * AMP_1 * Math.sin((2 * Math.PI * x) / (WAVE_1 * unit) + 0.6) +
    h * AMP_2 * Math.sin((2 * Math.PI * x) / (WAVE_2 * unit) + 2.2)
  );
}

/**
 * Label widths (px): while active (full size, bold) and after (smaller). No
 * label is wider than LABEL_MAX of the window (the scene cuts it short with
 * an ellipsis), so even a long title fits.
 */
export function labelWidths(
  text: string,
  sub: string,
  icon: IconId | null,
  size: BranchesSize,
): { active: number; past: number } {
  const iconPx = icon ? ICON_EM * size.fontPx : 0;
  const subPx = sub ? size.measure(sub, false) * 0.7 : 0;
  const max = size.width * LABEL_MAX;
  const active = Math.min(max, Math.max(size.measure(text, true) + iconPx, subPx));
  const past = Math.min(max, Math.max(size.measure(text, false) + iconPx, subPx)) * PAST_SCALE;
  return { active, past };
}

interface Draft {
  id: number;
  kind: NodeKind;
  text: string;
  sub: string;
  icon: IconId | null;
  start: number;
  until: number;
}

/**
 * Lays out a song: the title (if any), then every word and long break in
 * order, each at the next branch point that keeps its label clear of the
 * last label on its side of the line.
 */
export function branchesLayout(
  track: WordTrack,
  title: { text: string; sub: string } | null,
  size: BranchesSize,
): BranchesLayout {
  const { width } = size;
  const nodes: BranchNode[] = [];
  const spans: BranchesLayout["spans"] = track.lines.map(() => null);
  const lastOnSide: (BranchNode | null)[] = [null, null];
  let parity = 0;
  let cursor = 0;

  const place = (draft: Draft, minAx: number, fixedAx?: number): BranchNode => {
    const up = parity % 2 === 0;
    parity += 1;
    const side = up ? 0 : 1;
    const { active } = labelWidths(draft.text, draft.sub, draft.icon, size);
    const h = size.height * randomIn(draft.id, 11, BRANCH_MIN, BRANCH_MAX);
    const lean = fixedAx === undefined ? h * randomIn(draft.id, 12, -LEAN, LEAN) : 0;
    let ax = fixedAx ?? minAx;
    const previous = lastOnSide[side];
    if (previous && fixedAx === undefined) {
      // Clear of the last label on this side at the size it still has when
      // this one appears (fast words: it hasn't finished shrinking yet).
      const widths = labelWidths(previous.text, previous.sub, previous.icon, size);
      const lit = litAt({ until: previous.until, dim: DIM_MS }, draft.start);
      const half = lerp(widths.past, widths.active, lit) / 2;
      const clear = previous.nx + half + active / 2 + LABEL_MARGIN * size.fontPx * PAST_SCALE;
      ax = Math.max(ax, clear - lean);
    }
    const ay = curveY(ax, size);
    const dir = up ? -1 : 1;
    const node: BranchNode = {
      ...draft,
      dim: DIM_MS,
      up,
      ax,
      ay,
      cx: ax + lean * 0.2,
      cy: ay + dir * h * 0.6,
      nx: ax + lean,
      ny: ay + dir * h,
    };
    lastOnSide[side] = node;
    nodes.push(node);
    return node;
  };

  const firstStart = track.words[0]?.start ?? Infinity;
  if (title) {
    place(
      {
        id: -1,
        kind: "title",
        text: title.text,
        sub: title.sub,
        icon: null,
        start: -Infinity,
        until: firstStart,
      },
      0,
      0,
    );
  }
  cursor = width * INTRO_SPAN;

  // Words grouped by line, in time order.
  const byLine = new Map<number, WordTrack["words"]>();
  for (const word of track.words) {
    const list = byLine.get(word.line) ?? [];
    list.push(word);
    byLine.set(word.line, list);
  }

  let breaks = 0;
  let placedAny = false;
  track.lines.forEach((line, index) => {
    if (line.kind === "gap") {
      const x0 = cursor + (placedAny ? width * LINE_STEP : 0);
      const id = -2 - breaks;
      breaks += 1;
      const start = line.start + Math.min(3000, (line.end - line.start) * 0.25);
      const note = place(
        { id, kind: "note", text: "♪", sub: "", icon: null, start, until: line.end },
        x0 + width * BREAK_SPAN * 0.35,
      );
      const span = { x0, x1: Math.max(x0 + width * BREAK_SPAN, note.ax) };
      spans[index] = span;
      cursor = span.x1;
      placedAny = true;
      return;
    }
    const words = byLine.get(index);
    if (!words || words.length === 0) return;
    if (placedAny) cursor += width * LINE_STEP;
    let x0 = Infinity;
    let x1 = -Infinity;
    for (const word of words) {
      const next = track.words[word.key + 1]?.start ?? Infinity;
      const icon = iconFor(word.text);
      const node = place(
        {
          id: word.key,
          kind: "word",
          text: word.text,
          sub: "",
          icon,
          start: word.start,
          until: Math.min(next, word.end + HOLD_MS),
        },
        cursor,
      );
      const half = labelWidths(word.text, "", icon, size).active / 2;
      x0 = Math.min(x0, node.ax, node.nx - half);
      x1 = Math.max(x1, node.ax, node.nx + half);
      cursor = node.ax + width * STEP;
    }
    spans[index] = { x0, x1 };
    placedAny = true;
  });

  nodes.forEach((node, i) => {
    const next = nodes[i + 1];
    // A long break's ♪ stays active until the next node.
    if (node.kind === "note") node.until = Math.min(node.until, next?.start ?? Infinity);
    // Dim as quickly as the next node takes its turn, so one word is lit.
    node.dim = dimBefore(next);
  });

  const keys: BranchesLayout["keys"] = [{ start: 0, x: 0 }];
  const reach: BranchesLayout["reach"] = [{ start: 0, x: 0 }];
  for (const node of nodes) {
    const right = Math.max(
      reach[reach.length - 1].x,
      node.nx + labelWidths(node.text, node.sub, node.icon, size).active / 2,
    );
    if (node.start > 0) {
      keys.push({ start: node.start, x: node.ax });
      reach.push({ start: node.start, x: right });
    } else {
      // The title (and a word at 0): already there at the start.
      if (node.start === 0) keys[0] = { start: 0, x: node.ax };
      reach[0] = { start: 0, x: right };
    }
  }
  const lastLine = track.lines.at(-1);
  const lastKey = keys[keys.length - 1];
  keys.push({
    start: Math.max(lastKey.start + 1000, (lastLine?.end ?? 0) + END_MS),
    x: Math.max(cursor, lastKey.x) + width * END_SPAN,
  });
  return { size, nodes, keys, reach, intro: introView(nodes, size), spans };
}

/** The view before the first line: the root at INTRO_AT, or further in for a wide title. */
function introView(nodes: BranchNode[], size: BranchesSize): number {
  const root = nodes.find((n) => n.ax === 0 && n.kind === "title");
  const half = root ? labelWidths(root.text, root.sub, null, size).active / 2 : 0;
  return -Math.max(size.width * INTRO_AT, half + size.width * 0.04);
}

/** Straight-line lookup in time-ordered keyframes. */
function keyAt(keys: readonly { start: number; x: number }[], t: number): number {
  const i = lastStartedAt(keys, t);
  if (i < 0) return keys[0]?.x ?? 0;
  const a = keys[i];
  const b = keys[i + 1];
  if (!b) return a.x;
  return lerp(a.x, b.x, (t - a.start) / Math.max(1, b.start - a.start));
}

/**
 * What to show without lyrics: the song's title as the root node and the
 * message on a node below the line, both lit for good, on a short line
 * that's already drawn.
 */
export function messageLayout(
  title: { text: string; sub: string } | null,
  message: { text: string; sub: string },
  size: BranchesSize,
): BranchesLayout {
  const fixed = (
    id: number,
    text: { text: string; sub: string },
    ax: number,
    up: boolean,
  ): BranchNode => {
    const ay = curveY(ax, size);
    const dir = up ? -1 : 1;
    return {
      id,
      kind: "title",
      text: text.text,
      sub: text.sub,
      icon: null,
      start: -Infinity,
      until: Infinity,
      dim: DIM_MS,
      up,
      ax,
      ay,
      cx: ax,
      cy: ay + dir * size.height * 0.09,
      nx: ax,
      ny: ay + dir * size.height * 0.15,
    };
  };
  const nodes = title ? [fixed(-1, title, 0, true)] : [];
  const messageX = title ? size.width * 0.24 : 0;
  nodes.push(fixed(-2, message, messageX, !title));
  const intro = introView(nodes, size);
  const messageHalf = labelWidths(message.text, message.sub, null, size).active / 2;
  // The tip rests a little past the message, about 60 % across the view.
  const tip = Math.max(size.width * 0.6 + intro, messageX + size.width * 0.12);
  return {
    size,
    nodes,
    keys: [{ start: 0, x: tip }],
    reach: [{ start: 0, x: messageX + messageHalf }],
    intro,
    spans: [],
  };
}

/** Where the tip is at `t`: straight between keyframes. */
export function tipAt(keys: BranchesLayout["keys"], t: number): number {
  return keyAt(keys, t);
}

/** The camera for a line: its stretch centred, or started near the left if wide. */
function spanTarget(span: { x0: number; x1: number }, width: number): number {
  return span.x1 - span.x0 <= width * CENTRE_MAX
    ? (span.x0 + span.x1) / 2 - width / 2
    : span.x0 - width * 0.08;
}

/** The latest line at or before `index` that has a stretch. */
function spanAtOrBefore(
  spans: BranchesLayout["spans"],
  index: number,
): { index: number; span: { x0: number; x1: number } } | null {
  for (let i = index; i >= 0; i--) {
    const span = spans[i];
    if (span) return { index: i, span };
  }
  return null;
}

export function branchesFrame(
  layout: BranchesLayout,
  lines: readonly Line[],
  t: number,
  options: { reducedMotion: boolean },
): BranchesFrame {
  const { size, spans } = layout;
  const width = size.width;
  const tipX = tipAt(layout.keys, t);

  // The camera pans to each line (or break) as it starts, from the last one.
  const intro = layout.intro;
  let target = intro;
  let from = intro;
  let panStart = -Infinity;
  const current = spanAtOrBefore(spans, lastStartedAt(lines, t));
  if (current) {
    target = spanTarget(current.span, width);
    const before = spanAtOrBefore(spans, current.index - 1);
    from = before ? spanTarget(before.span, width) : intro;
    panStart = lines[current.index].start;
  }
  const pan = options.reducedMotion ? 1 : easeInOut(progress(t, panStart, PAN_MS));
  // …and follows the tip and the newest label on lines too wide to show at
  // once (smoothly: both move straight from one word to the next).
  const camX = Math.max(
    lerp(from, target, pan),
    tipX - width * FOLLOW,
    keyAt(layout.reach, t) - width * REACH,
  );

  const left = camX - width * 0.35;
  const right = camX + width * 1.35;
  const nodes: NodeState[] = [];
  for (let n = lastStartedAt(layout.nodes, t); n >= 0; n--) {
    const node = layout.nodes[n];
    if (node.ax < left - width) break;
    if (Math.max(node.ax, node.nx) < left || Math.min(node.ax, node.nx) > right) continue;
    // Branch and label start together as the word does (nodeTiming.ts).
    nodes.push({ node, ...appearAt(node, t, options.reducedMotion), active: litAt(node, t) });
  }
  nodes.reverse();
  return { camX, tipX, tipY: curveY(tipX, size), nodes };
}
