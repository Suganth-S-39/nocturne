// Constellation (PROMPT.md §10.9), the layout half. Each lyric line becomes a
// constellation: every word a four-point star with its label underneath (or
// above, when a line to or from the star would otherwise cross it), placed by
// a seeded random walk that leans left to right inside a safe area. Each step
// tries headings and lengths around the current heading and keeps the first
// spot where labels stay apart, the new line crosses none of the line's
// earlier ones and runs through no word; if nothing fits, it gives those up
// one at a time. A long line that can't fit at full size is drawn a little
// smaller. A thin line traces from the previous star as each word starts; the
// newest star is lit (bigger, a halo ring, a bold label) and earlier ones
// shrink and dim. When the next line starts, the old constellation fades and
// drifts away. Long breaks show a lone ♪ star, and the song's title is a star
// before the first line (not in demo mode).
//
// Pure: stars are placed once per song and size (constellationLayout), and
// every frame follows from `t` (constellationFrame).

import { clamp, easeInOut, progress } from "../../engine/easing";
import { random01, randomIn } from "../../engine/hash";
import { DIM_MS, HOLD_MS, appearAt, dimBefore, litAt } from "../nodeTiming";
import { lastStartedAt, type WordTrack } from "../wordTrack";

/** Where stars and their labels may go, as shares of the window. */
export const SAFE = { x0: 0.12, x1: 0.88, y0: 0.18, y1: 0.82 };
/** From a star's centre to its label's near edge, in label sizes (em). */
export const LABEL_GAP = 0.75;
/** A label's line height, and its second line's (the title's artist), in em. */
const LABEL_LINE = 1.2;
const SUB_LINE = 0.9;
/** Room kept clear around a star (its halo), and between labels, in em. */
const STAR_ROOM = 0.85;
const LABEL_MARGIN = 0.45;
/** No label is wider than this share of the window. */
export const LABEL_MAX = 0.7;
/** Past labels are drawn at this scale. */
export const PAST_SCALE = 0.62;
/** An old constellation fades and drifts away over this. */
export const LEAVE_MS = 1000;
/** A long break's ♪ star waits this long (at most) after the break starts. */
const NOTE_DELAY_MS = 1200;
/** Headings tried at each step, as turns (degrees) from the current one. */
const TURNS = [0, 20, 40, 60, 80, 100, 120, 140, 160, 180];
/** Step lengths tried at each heading, as shares of the line's step. */
const LENGTHS = [1, 1.3, 0.75, 1.6, 2, 0.55];
/** Sizes tried for a line that doesn't fit at full size, and walks tried at each. */
const SCALES = [1, 0.85, 0.72, 0.6, 0.5];
const WALKS = 4;

export interface ConstellationSize {
  width: number;
  height: number;
  /** The lit label's font size, px. */
  fontPx: number;
  /** A label's width in px at fontPx, bold (lit) or not. */
  measure: (text: string, bold: boolean) => number;
}

export type StarKind = "word" | "title" | "note";

export interface Star {
  /** Word key; −1 the title; −2 a message; −10 − i the ♪ of the i-th long break. */
  id: number;
  kind: StarKind;
  text: string;
  /** A second, smaller line (the artist under the title, a message's hint). */
  sub: string;
  start: number;
  /** When its turn ends. */
  until: number;
  /** How long it takes to dim after that. */
  dim: number;
  x: number;
  y: number;
  /** The label sits above the star rather than under it. */
  above: boolean;
}

export interface Group {
  /** Index into the lyrics' lines; −1 for the title or a message. */
  line: number;
  /** When it begins (and the one before starts to leave). */
  start: number;
  /** When the next one begins and this one fades and drifts away. */
  leave: number;
  /** Positions (and `scale`, `centre`) are valid once `placed`: see placeGroup. */
  stars: Star[];
  /** Whether a line traces from each star to the next (a lyric line). */
  traced: boolean;
  /** Its stars' and labels' size: 1, or smaller for a line that wouldn't fit. */
  scale: number;
  /** How far it drifts as it leaves (px), shrinking toward `centre`. */
  drift: { x: number; y: number };
  centre: { x: number; y: number };
  /**
   * Whether the stars have positions. A lyric line is placed the first time
   * it's shown (a hard line takes a few ms, a whole song would take more);
   * the result is the same whenever that is.
   */
  placed: boolean;
}

export interface ConstellationLayout {
  size: ConstellationSize;
  /** In time order. */
  groups: Group[];
}

export interface StarState {
  star: Star;
  /** 0 → 1 as the line from the previous star draws in. */
  trace: number;
  /** 0 → 1 as the star and its label appear. */
  show: number;
  /** 1 while it's the newest star, then dimming. */
  active: number;
}

export interface GroupState {
  group: Group;
  opacity: number;
  dx: number;
  dy: number;
  scale: number;
  /** The stars that have started, in order. */
  stars: StarState[];
}

export interface ConstellationFrame {
  /** The current constellation, after any still drifting away. */
  groups: GroupState[];
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Point {
  x: number;
  y: number;
}

/** The size with labels and stars scaled (a constellation drawn smaller). */
export function scaledSize(size: ConstellationSize, scale: number): ConstellationSize {
  if (scale === 1) return size;
  return {
    ...size,
    fontPx: size.fontPx * scale,
    measure: (text, bold) => size.measure(text, bold) * scale,
  };
}

/** A label's width in px when lit (its widest), capped at LABEL_MAX of the window. */
export function labelWidth(text: string, sub: string, size: ConstellationSize): number {
  const subPx = sub ? size.measure(sub, false) * 0.75 : 0;
  return Math.min(size.width * LABEL_MAX, Math.max(size.measure(text, true), subPx));
}

/** The box a star's label takes when lit: centred under the star, or above it. */
export function labelBox(
  at: Point,
  width: number,
  sub: boolean,
  size: ConstellationSize,
  above = false,
): Box {
  const height = (LABEL_LINE + (sub ? SUB_LINE : 0)) * size.fontPx;
  const gap = LABEL_GAP * size.fontPx;
  const top = above ? at.y - gap - height : at.y + gap;
  return { x0: at.x - width / 2, x1: at.x + width / 2, y0: top, y1: top + height };
}

/** The room kept clear around a star. */
export function starBox(at: Point, size: ConstellationSize): Box {
  const r = STAR_ROOM * size.fontPx;
  return { x0: at.x - r, x1: at.x + r, y0: at.y - r, y1: at.y + r };
}

export function boxesOverlap(a: Box, b: Box, margin = 0): boolean {
  return (
    a.x0 < b.x1 + margin && b.x0 < a.x1 + margin && a.y0 < b.y1 + margin && b.y0 < a.y1 + margin
  );
}

/** Whether segments ab and cd cross (touching at an end doesn't count). */
export function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) =>
    Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Whether segment ab passes through a box (Liang–Barsky clipping). */
export function segmentHitsBox(a: Point, b: Point, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return (
    clip(-dx, a.x - box.x0) &&
    clip(dx, box.x1 - a.x) &&
    clip(-dy, a.y - box.y0) &&
    clip(dy, box.y1 - a.y) &&
    t0 <= t1
  );
}

function safeArea(size: ConstellationSize): Box {
  return {
    x0: size.width * SAFE.x0,
    x1: size.width * SAFE.x1,
    y0: size.height * SAFE.y0,
    y1: size.height * SAFE.y1,
  };
}

function inside(box: Box, area: Box): boolean {
  return box.x0 >= area.x0 && box.x1 <= area.x1 && box.y0 >= area.y0 && box.y1 <= area.y1;
}

/** How clear a box is of others: the smallest gap (negative when overlapping). */
function clearance(box: Box, others: Box[]): number {
  let best = Infinity;
  for (const o of others) {
    const gapX = Math.max(o.x0 - box.x1, box.x0 - o.x1);
    const gapY = Math.max(o.y0 - box.y1, box.y0 - o.y1);
    best = Math.min(best, Math.max(gapX, gapY));
  }
  return best;
}

export interface Placed {
  x: number;
  y: number;
  above: boolean;
}

/**
 * One try at placing a line's stars at one size. `quality` is the loosest
 * stage any star needed: 0 everything clear; 1 some lines cross; 2 a line
 * runs through a word; 3 labels overlap; 4 a star had to be pulled inside.
 */
function walk(
  texts: string[],
  seed: number,
  size: ConstellationSize,
): {
  placed: Placed[];
  quality: number;
} {
  const area = safeArea(size);
  const { fontPx } = size;
  const n = texts.length;
  const widths = texts.map((text) => labelWidth(text, "", size));
  const areaW = area.x1 - area.x0;
  const areaH = area.y1 - area.y0;
  const step = clamp(Math.sqrt((areaW * areaH) / Math.max(n, 3)) * 0.7, fontPx * 2.4, areaW * 0.26);
  const margin = LABEL_MARGIN * fontPx;
  const room = STAR_ROOM * fontPx;

  const placed: Placed[] = [];
  const labels: Box[] = [];
  const stars: Box[] = [];
  let quality = 0;

  // The first star: the left part of the area, around the middle in height.
  const firstHalf = Math.max(widths[0] / 2, room);
  const first = {
    x: Math.min(area.x0 + firstHalf + areaW * 0.25 * random01(seed, 1), area.x1 - firstHalf),
    y:
      area.y0 +
      room +
      (areaH - room - (LABEL_GAP + LABEL_LINE) * fontPx) * randomIn(seed, 2, 0.3, 0.7),
  };
  placed.push({ ...first, above: false });
  labels.push(labelBox(first, widths[0], false, size));
  stars.push(starBox(first, size));
  let heading = randomIn(seed, 3, -0.6, 0.6);

  for (let i = 1; i < n; i++) {
    const prev = placed[i - 1];
    const flip = random01(seed, 100 + i) < 0.5 ? 1 : -1;
    const stretch = randomIn(seed, 200 + i, 0.9, 1.1);
    const candidates: Point[] = [];
    for (const turn of TURNS) {
      for (const sign of turn === 0 || turn === 180 ? [1] : [flip, -flip]) {
        const angle = heading + (sign * turn * Math.PI) / 180;
        for (const length of LENGTHS) {
          const d = step * length * stretch;
          candidates.push({ x: prev.x + d * Math.cos(angle), y: prev.y + d * Math.sin(angle) });
        }
      }
    }

    /** Whether the line prev → p runs through earlier lines' or labels' way. */
    const fit = (
      p: Point,
      stage: number,
    ): { label: Box; above: boolean; prevLabel: Box | null } | null => {
      const star = starBox(p, size);
      if (!inside(star, area)) return null;
      if (stars.some((b) => boxesOverlap(star, b)) || labels.some((b) => boxesOverlap(star, b))) {
        return null;
      }
      let prevLabel: Box | null = null;
      if (stage <= 1) {
        // No line through another word…
        for (let j = 0; j < i - 1; j++) if (segmentHitsBox(prev, p, labels[j])) return null;
        // …nor through the previous star's own: move its label to the other side, if that's clear.
        if (segmentHitsBox(prev, p, labels[i - 1])) {
          const alt = labelBox(prev, widths[i - 1], false, size, !prev.above);
          const clear =
            inside(alt, area) &&
            !boxesOverlap(alt, star) &&
            !segmentHitsBox(prev, p, alt) &&
            labels.every((b, j) => j === i - 1 || !boxesOverlap(alt, b, margin)) &&
            stars.every((b, j) => j === i - 1 || !boxesOverlap(alt, b)) &&
            placed.every((q, j) => j + 1 >= i || !segmentHitsBox(q, placed[j + 1], alt));
          if (!clear) return null;
          prevLabel = alt;
        }
      }
      if (stage === 0) {
        // No crossing an earlier line (except the one ending where this starts).
        for (let j = 0; j + 2 < i; j++) {
          if (segmentsCross(placed[j], placed[j + 1], prev, p)) return null;
        }
      }
      for (const above of [false, true]) {
        const label = labelBox(p, widths[i], false, size, above);
        if (!inside(label, area)) continue;
        if (stage <= 1 && segmentHitsBox(prev, p, label)) continue;
        const others = labels.map((b, j) => (j === i - 1 && prevLabel ? prevLabel : b));
        if (others.some((b) => boxesOverlap(label, b, margin))) continue;
        if (stars.some((b) => boxesOverlap(label, b))) continue;
        return { label, above, prevLabel };
      }
      return null;
    };

    let chosen: { p: Point; label: Box; above: boolean; prevLabel: Box | null } | null = null;
    for (let stage = 0; stage <= 2 && !chosen; stage++) {
      for (const p of candidates) {
        const found = fit(p, stage);
        if (found) {
          chosen = { p, ...found };
          quality = Math.max(quality, stage);
          break;
        }
      }
    }
    if (!chosen) {
      // The clearest spot that's inside, overlaps and all.
      let best = -Infinity;
      for (const p of candidates) {
        const label = labelBox(p, widths[i], false, size);
        const star = starBox(p, size);
        if (!inside(label, area) || !inside(star, area)) continue;
        const score = Math.min(clearance(label, [...labels, ...stars]), clearance(star, labels));
        if (score > best) {
          best = score;
          chosen = { p, label, above: false, prevLabel: null };
        }
      }
      quality = Math.max(quality, 3);
    }
    if (!chosen) {
      // Nowhere inside at all (a tiny window): the first candidate, pulled in.
      const half = Math.max(widths[i] / 2, room);
      const p = {
        x: clamp(candidates[0].x, area.x0 + half, area.x1 - half),
        y: clamp(candidates[0].y, area.y0 + room, area.y1 - (LABEL_GAP + LABEL_LINE) * fontPx),
      };
      chosen = { p, label: labelBox(p, widths[i], false, size), above: false, prevLabel: null };
      quality = 4;
    }
    if (chosen.prevLabel) {
      placed[i - 1] = { ...prev, above: !prev.above };
      labels[i - 1] = chosen.prevLabel;
    }
    placed.push({ ...chosen.p, above: chosen.above });
    labels.push(chosen.label);
    stars.push(starBox(chosen.p, size));
    // Lean back toward the reading direction (rightwards).
    heading = Math.atan2(chosen.p.y - prev.y, chosen.p.x - prev.x) * 0.75;
  }

  // Centre the whole constellation, labels included, in the safe area.
  const all = [...labels, ...stars];
  const x0 = Math.min(...all.map((b) => b.x0));
  const x1 = Math.max(...all.map((b) => b.x1));
  const y0 = Math.min(...all.map((b) => b.y0));
  const y1 = Math.max(...all.map((b) => b.y1));
  const shiftX = (area.x0 + area.x1) / 2 - (x0 + x1) / 2;
  const shiftY = (area.y0 + area.y1) / 2 - (y0 + y1) / 2;
  return {
    placed: placed.map((p) => ({ x: p.x + shiftX, y: p.y + shiftY, above: p.above })),
    quality,
  };
}

/**
 * Places one line's stars: at full size if a walk (of a few, from different
 * seeds) fits them with clear labels and no line through a word (crossings
 * allowed only when nothing else works), otherwise a little smaller, keeping
 * the best try.
 */
export function placeLine(
  texts: string[],
  seed: number,
  size: ConstellationSize,
): { placed: Placed[]; scale: number } {
  let best: { placed: Placed[]; quality: number; scale: number } | null = null;
  for (const scale of SCALES) {
    for (let attempt = 0; attempt < WALKS; attempt++) {
      const result = walk(texts, seed + attempt * 7919, scaledSize(size, scale));
      if (!best || result.quality < best.quality) best = { ...result, scale };
      if (result.quality === 0) return best;
    }
    if (best && best.quality <= 1) return best;
  }
  return best ?? { placed: [], scale: 1 };
}

function drift(seed: number, size: ConstellationSize): Group["drift"] {
  return {
    x: size.width * randomIn(seed, 5, -0.06, 0.06),
    y: -size.height * randomIn(seed, 6, 0.03, 0.06),
  };
}

/** Where a single star (the title, a ♪) sits: the middle, a little high. */
function middle(size: ConstellationSize): Point {
  return { x: size.width / 2, y: size.height * 0.44 };
}

function single(
  line: number,
  star: Omit<Star, "x" | "y" | "above" | "dim">,
  start: number,
  size: ConstellationSize,
): Group {
  const centre = middle(size);
  return {
    line,
    start,
    leave: Infinity,
    stars: [{ ...star, ...centre, above: false, dim: DIM_MS }],
    traced: false,
    scale: 1,
    drift: drift(line, size),
    centre,
    placed: true,
  };
}

/** Gives a lyric line's stars their positions, the first time it's needed. */
export function placeGroup(group: Group, size: ConstellationSize): Group {
  if (group.placed) return group;
  const { placed, scale } = placeLine(
    group.stars.map((star) => star.text),
    group.line,
    size,
  );
  group.stars.forEach((star, i) => {
    star.x = placed[i].x;
    star.y = placed[i].y;
    star.above = placed[i].above;
  });
  const xs = placed.map((p) => p.x);
  const ys = placed.map((p) => p.y);
  group.scale = scale;
  group.centre = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
  group.placed = true;
  return group;
}

/** Places every line now (for tests and tools; scenes place lazily). */
export function placeAll(layout: ConstellationLayout): ConstellationLayout {
  for (const group of layout.groups) placeGroup(group, layout.size);
  return layout;
}

/** Lays out a song: the title star (if any), then each line and long break. */
export function constellationLayout(
  track: WordTrack,
  title: { text: string; sub: string } | null,
  size: ConstellationSize,
): ConstellationLayout {
  const groups: Group[] = [];
  if (title) {
    groups.push(
      single(
        -1,
        {
          id: -1,
          kind: "title",
          text: title.text,
          sub: title.sub,
          start: -Infinity,
          until: Infinity,
        },
        -Infinity,
        size,
      ),
    );
  }

  const byLine = new Map<number, WordTrack["words"]>();
  for (const word of track.words) {
    const list = byLine.get(word.line) ?? [];
    list.push(word);
    byLine.set(word.line, list);
  }

  let breaks = 0;
  track.lines.forEach((line, index) => {
    if (line.kind === "gap") {
      const start = line.start + Math.min(NOTE_DELAY_MS, (line.end - line.start) * 0.3);
      const note = { id: -10 - breaks, kind: "note" as const, text: "♪", sub: "" };
      groups.push(single(index, { ...note, start, until: line.end }, line.start, size));
      breaks += 1;
      return;
    }
    const words = byLine.get(index);
    if (!words || words.length === 0) return;
    groups.push({
      line: index,
      start: Math.min(line.start, words[0].start),
      leave: Infinity,
      stars: words.map((word) => ({
        id: word.key,
        kind: "word" as const,
        text: word.text,
        sub: "",
        start: word.start,
        until: Math.min(track.words[word.key + 1]?.start ?? Infinity, word.end + HOLD_MS),
        dim: DIM_MS,
        x: 0,
        y: 0,
        above: false,
      })),
      traced: true,
      scale: 1,
      drift: drift(index, size),
      centre: middle(size),
      placed: false,
    });
  });

  groups.forEach((group, i) => {
    group.leave = groups[i + 1]?.start ?? Infinity;
  });
  // The title stays lit until the first line; a ♪ until the break ends.
  for (const group of groups) {
    for (const star of group.stars) {
      if (star.kind !== "word") star.until = Math.min(star.until, group.leave);
    }
  }
  const stars = groups.flatMap((group) => group.stars);
  stars.forEach((star, i) => {
    star.dim = dimBefore(stars[i + 1]);
  });
  return { size, groups };
}

/**
 * Without lyrics: the title (if any) and the message as two lit stars, one
 * above the other, with no line between them.
 */
export function messageLayout(
  title: { text: string; sub: string } | null,
  message: { text: string; sub: string },
  size: ConstellationSize,
): ConstellationLayout {
  const star = (id: number, text: { text: string; sub: string }, at: Point): Star => ({
    id,
    kind: "title",
    text: text.text,
    sub: text.sub,
    start: -Infinity,
    until: Infinity,
    dim: DIM_MS,
    ...at,
    above: false,
  });
  const centre = middle(size);
  const stars = title
    ? [
        star(-1, title, { x: size.width / 2, y: size.height * 0.3 }),
        star(-2, message, { x: size.width / 2, y: size.height * 0.56 }),
      ]
    : [star(-2, message, centre)];
  return {
    size,
    groups: [
      {
        line: -1,
        start: -Infinity,
        leave: Infinity,
        stars,
        traced: false,
        scale: 1,
        drift: { x: 0, y: 0 },
        centre,
        placed: true,
      },
    ],
  };
}

export function constellationFrame(
  layout: ConstellationLayout,
  t: number,
  options: { reducedMotion: boolean },
): ConstellationFrame {
  const out: GroupState[] = [];
  const { groups } = layout;
  for (let i = lastStartedAt(groups, t); i >= 0; i--) {
    const group = groups[i];
    const leaving = progress(t, group.leave, LEAVE_MS);
    // Earlier groups left before this one did.
    if (leaving >= 1) break;
    placeGroup(group, layout.size);
    const away = easeInOut(leaving);
    const stars: StarState[] = [];
    for (const star of group.stars) {
      if (star.start > t) break;
      const { grow, show } = appearAt(star, t, options.reducedMotion);
      stars.push({ star, trace: grow, show, active: litAt(star, t) });
    }
    // With reduced motion it only fades.
    const still = options.reducedMotion || away === 0;
    out.push({
      group,
      opacity: 1 - away,
      dx: still ? 0 : group.drift.x * away,
      dy: still ? 0 : group.drift.y * away,
      scale: still ? 1 : 1 - 0.12 * away,
      stars,
    });
  }
  return { groups: out.reverse() };
}
