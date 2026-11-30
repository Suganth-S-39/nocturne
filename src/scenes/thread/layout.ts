// Thread (PROMPT.md §10.10), the layout half. The song as a chat: a small
// header (the song's title, not in demo mode, and "Today HH:MM"), then one
// message bubble per lyric line, alternating left (incoming, dark) and right
// (outgoing, blue), or by singer when the lyrics tag their lines with names
// ("M:", "(Female)"…). The bubble being sung types in word by word, each word
// the moment it starts, the newest one popping a little larger before it
// settles; older bubbles slide up and fade near the top. Typing dots hold the
// next bubble's place during longer pauses.
//
// Line breaks are worked out here rather than by the browser, for every word
// count, so a bubble grows smoothly as words arrive and bubbles stack by their
// real heights. Pure: the layout is built once per song and size, and every
// frame follows from `t`.

import { easeEnter, lerp, progress, smoothstep } from "../../engine/easing";
import type { Line } from "../../lyrics/types";
import { lastStartedAt } from "../wordTrack";

export type Side = "in" | "out";

export interface ThreadSize {
  width: number;
  height: number;
  /** Message text size, px. */
  fontPx: number;
  /** A text's width in px at fontPx (the lyric font). */
  measure: (text: string) => number;
}

/** The column the chat sits in: about a phone's width of text, centred. */
const COLUMN_EM = 18;
const COLUMN_MAX = 0.9;
/** A bubble is at most this share of the column wide. */
export const BUBBLE_MAX = 0.78;
/** Bubble padding, line height and the gap between bubbles, in font sizes. */
const PAD_X_EM = 0.72;
const PAD_Y_EM = 0.42;
const LINE_EM = 1.25;
const GAP_EM = 0.45;
/** The newest bubble's bottom, and where older ones fade out (shares of the height). */
const ANCHOR = 0.8;
const FADE_TOP = 0.17;
const FADE_ZONE = 0.07;
/** Bubbles kept on screen (the faded ones beyond aren't drawn). */
const MAX_ITEMS = 8;
/** A new bubble's place opens over this; a bubble grows to fit a word over GROW_MS. */
const ARRIVE_MS = 240;
const GROW_MS = 120;
/** The newest word starts this much larger and settles over POP_MS. */
const POP = 0.16;
const POP_MS = 280;
/** Typing dots show before a line after a pause this long, for at most TYPING_LEAD_MS. */
const TYPING_PAUSE_MS = 1_500;
const TYPING_LEAD_MS = 2_400;
/** One round of the dots' bounce. */
export const DOTS_MS = 1_200;
/** Typing dots: width in font sizes. */
const DOTS_EM = 3.1;
/** Speakers are trusted when this share of lines (and at least MIN_TAGGED) carry a tag. */
const TAGGED_SHARE = 0.2;
const MIN_TAGGED = 3;
const MAX_SPEAKERS = 4;

export interface BubbleShape {
  /** The text of each row, as drawn. */
  rows: string[];
  width: number;
  height: number;
}

export interface ThreadBubble {
  /** Index into the lyrics' lines. */
  line: number;
  side: Side;
  /** The words shown (a speaker tag left out), when each appears, and what
   * joins it to the next ("" for scripts without spaces). */
  words: string[];
  times: number[];
  joins: string[];
  start: number;
  /** When typing dots start holding its place (= start when there are none). */
  opens: number;
  /** The bubble with its first k + 1 words, at index k. */
  shapes: BubbleShape[];
}

export interface ThreadMetrics {
  colX: number;
  colW: number;
  maxBubble: number;
  padX: number;
  padY: number;
  lineH: number;
  gap: number;
  anchorY: number;
  dotsW: number;
  /** Height of a one-row bubble (and of the typing dots). */
  rowBubbleH: number;
  headerH: number;
}

export interface ThreadLayout {
  size: ThreadSize;
  metrics: ThreadMetrics;
  bubbles: ThreadBubble[];
  header: { title: string; sub: string } | null;
  /** Without lyrics: the message, shown as a note under the header. */
  note: { text: string; sub: string } | null;
}

export interface ThreadItem {
  key: string;
  kind: "header" | "bubble" | "typing" | "note";
  side: Side | null;
  x: number;
  y: number;
  w: number;
  h: number;
  opacity: number;
  /** Bubbles: its shape now, how many words show, the newest word's scale, and
   * whether it has the tail (the last of a run on its side). */
  shape: BubbleShape | null;
  shown: number;
  pop: number;
  tail: boolean;
  /** Typing dots: 0..1 through the bounce. */
  phase: number;
}

export function threadMetrics(size: ThreadSize, header: boolean): ThreadMetrics {
  const px = size.fontPx;
  const colW = Math.min(size.width * COLUMN_MAX, Math.max(px * COLUMN_EM, 300));
  const padY = px * PAD_Y_EM;
  const lineH = px * LINE_EM;
  return {
    colX: (size.width - colW) / 2,
    colW,
    maxBubble: colW * BUBBLE_MAX,
    padX: px * PAD_X_EM,
    padY,
    lineH,
    gap: px * GAP_EM,
    anchorY: size.height * ANCHOR,
    dotsW: px * DOTS_EM,
    rowBubbleH: lineH + 2 * padY,
    // A small title line (if any) over the "Today HH:MM" line, and a gap.
    headerH: px * ((header ? 0.78 * 1.3 : 0) + 0.64 * 1.3 + 0.6),
  };
}

// ------------------------------------------------------------ speakers

const BRACKET_TAG = /^\s*[([]\s*([^()[\]]{1,24}?)\s*[)\]]\s*:?\s+/u;
const NAME_TAG = /^\s*([\p{L}][\p{L}\p{N} .&'’-]{0,20}?)\s*:\s+/u;

/** A line's speaker tag ("M:", "(Female)", "[Both]") and how many words it takes. */
export function speakerTag(text: string): { name: string; words: number } | null {
  const match = BRACKET_TAG.exec(text) ?? NAME_TAG.exec(text);
  if (!match) return null;
  const words = match[0].trim().split(/\s+/).length;
  // The tag must leave some lyric behind.
  if (text.trim().split(/\s+/).length <= words) return null;
  return { name: match[1].trim().toLowerCase(), words };
}

/**
 * Which side each lyric line goes on: by speaker when enough lines carry a
 * tag (the first singer on the left, the next on the right, and so on;
 * untagged lines stay with the last singer), otherwise alternating.
 */
export function sidesFor(lines: readonly Line[]): { side: Side; dropWords: number }[] {
  const lyric = lines.filter((line) => line.kind === "lyric");
  const tags = lines.map((line) => (line.kind === "lyric" ? speakerTag(line.text) : null));
  const names = [...new Set(tags.filter((t) => t !== null).map((t) => t.name))];
  const tagged = tags.filter((t) => t !== null).length;
  const bySpeaker =
    tagged >= MIN_TAGGED && tagged >= lyric.length * TAGGED_SHARE && names.length <= MAX_SPEAKERS;
  let ordinal = 0;
  let side: Side = "in";
  return lines.map((line, i) => {
    if (line.kind !== "lyric") return { side, dropWords: 0 };
    const tag = tags[i];
    if (bySpeaker) {
      if (tag) side = names.indexOf(tag.name) % 2 === 0 ? "in" : "out";
    } else {
      side = ordinal % 2 === 0 ? "in" : "out";
    }
    ordinal += 1;
    return { side, dropWords: bySpeaker && tag ? tag.words : 0 };
  });
}

// ------------------------------------------------------------ line breaks

const graphemes =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function splitGraphemes(text: string): string[] {
  return graphemes ? Array.from(graphemes.segment(text), (s) => s.segment) : Array.from(text);
}

/** Cuts a word too wide for a row into pieces that fit (whole characters). */
function cutWord(word: string, maxText: number, measure: ThreadSize["measure"]): string[] {
  const pieces: string[] = [];
  let piece = "";
  for (const char of splitGraphemes(word)) {
    if (piece && measure(piece + char) > maxText) {
      pieces.push(piece);
      piece = char;
    } else {
      piece += char;
    }
  }
  if (piece) pieces.push(piece);
  return pieces;
}

/**
 * The bubble after each word arrives: rows broken greedily at `maxText`, so
 * each shape is the one before plus one word (a word too wide for a row is
 * cut). Widths include the padding.
 */
export function bubbleShapes(
  words: readonly string[],
  joins: readonly string[],
  size: ThreadSize,
  metrics: ThreadMetrics,
): BubbleShape[] {
  const maxText = Math.max(metrics.maxBubble - 2 * metrics.padX, size.fontPx);
  const rows: string[] = [];
  let widest = 0;
  const shapes: BubbleShape[] = [];
  words.forEach((word, i) => {
    const last = rows.length - 1;
    const joined = last >= 0 ? rows[last] + joins[i - 1] + word : word;
    if (last >= 0 && size.measure(joined) <= maxText) {
      rows[last] = joined;
    } else {
      if (last >= 0) widest = Math.max(widest, size.measure(rows[last]));
      const pieces = size.measure(word) > maxText ? cutWord(word, maxText, size.measure) : [word];
      for (const piece of pieces.slice(0, -1)) {
        rows.push(piece);
        widest = Math.max(widest, size.measure(piece));
      }
      rows.push(pieces[pieces.length - 1]);
    }
    const lastRow = size.measure(rows[rows.length - 1]);
    shapes.push({
      rows: [...rows],
      // A pixel of slack, so the browser's own rounding never wraps a row.
      width: Math.ceil(Math.max(widest, lastRow)) + 2 * metrics.padX + 1,
      height: rows.length * metrics.lineH + 2 * metrics.padY,
    });
  });
  return shapes;
}

// ------------------------------------------------------------ the song

export function threadLayout(
  lines: readonly Line[],
  size: ThreadSize,
  options: {
    header: { title: string; sub: string } | null;
    note?: { text: string; sub: string } | null;
  },
): ThreadLayout {
  const metrics = threadMetrics(size, options.header !== null);
  const sides = sidesFor(lines);
  const bubbles: ThreadBubble[] = [];
  let lastEnd = 0;
  let gapSince: number | null = null;
  lines.forEach((line, index) => {
    if (line.kind === "gap") {
      gapSince = line.start;
      return;
    }
    const { side, dropWords } = sides[index];
    const kept = line.words.slice(dropWords);
    if (kept.length === 0) return;
    const words = kept.map((w) => w.text);
    const joins = kept.map((w) => (w.spaceAfter ? " " : ""));
    const start = kept[0].start;
    // Typing dots before a line that follows a pause (or a long break).
    const pause = start - (gapSince ?? lastEnd);
    const lead = Math.min(TYPING_LEAD_MS, pause * 0.6);
    const opens = pause >= TYPING_PAUSE_MS ? start - lead : start;
    bubbles.push({
      line: index,
      side,
      words,
      times: kept.map((w) => w.start),
      joins,
      start,
      opens,
      shapes: bubbleShapes(words, joins, size, metrics),
    });
    lastEnd = line.end;
    gapSince = null;
  });
  return { size, metrics, bubbles, header: options.header, note: options.note ?? null };
}

// ------------------------------------------------------------ frames

export function threadFrame(
  layout: ThreadLayout,
  t: number,
  options: { reducedMotion: boolean },
): ThreadItem[] {
  const { metrics, bubbles, size } = layout;
  const motion = (value: number) => (options.reducedMotion ? 1 : value);
  const items: ThreadItem[] = [];
  const blank = {
    side: null,
    shape: null,
    shown: 0,
    pop: 1,
    tail: false,
    phase: 0,
  } satisfies Partial<ThreadItem>;
  let bottom = metrics.anchorY;

  if (layout.note) {
    const h = metrics.rowBubbleH * 1.6;
    items.push({
      ...blank,
      key: "note",
      kind: "note",
      x: metrics.colX,
      y: bottom - h,
      w: metrics.colW,
      h,
      opacity: 1,
    });
    bottom -= h + metrics.gap;
  }

  // Bubbles (and typing dots) from the newest up.
  const opened = lastStartedAt(
    bubbles.map((b) => ({ start: b.opens })),
    t,
  );
  for (let i = opened; i >= 0 && opened - i < MAX_ITEMS; i--) {
    const bubble = bubbles[i];
    const open = motion(easeEnter(progress(t, bubble.opens, ARRIVE_MS)));
    const x = (w: number) =>
      bubble.side === "in" ? metrics.colX : metrics.colX + metrics.colW - w;
    if (t < bubble.start) {
      // Typing dots, holding the place of the bubble to come.
      const h = metrics.rowBubbleH;
      const top = bottom - h * open;
      items.push({
        ...blank,
        key: `dots${bubble.line}`,
        kind: "typing",
        side: bubble.side,
        x: x(metrics.dotsW),
        y: top,
        w: metrics.dotsW,
        h,
        opacity: open,
        phase: ((((t - bubble.opens) % DOTS_MS) + DOTS_MS) % DOTS_MS) / DOTS_MS,
      });
      bottom = top - metrics.gap * open;
      continue;
    }
    const shown = Math.max(
      1,
      lastStartedAt(
        bubble.times.map((s) => ({ start: s })),
        t,
      ) + 1,
    );
    const to = bubble.shapes[shown - 1];
    const from =
      shown >= 2
        ? bubble.shapes[shown - 2]
        : { rows: to.rows, width: Math.min(to.width, metrics.dotsW), height: to.height };
    const grow = motion(easeEnter(progress(t, bubble.times[shown - 1], GROW_MS)));
    const w = lerp(from.width, to.width, grow);
    const h = lerp(from.height, to.height, grow);
    const top = bottom - h * open;
    const next = bubbles[i + 1];
    items.push({
      ...blank,
      key: `b${bubble.line}`,
      kind: "bubble",
      side: bubble.side,
      x: x(w),
      y: top,
      w,
      h,
      opacity: open,
      shape: to,
      shown,
      pop:
        1 + POP * motionless(options.reducedMotion, progress(t, bubble.times[shown - 1], POP_MS)),
      // The last bubble of a run on its side carries the tail.
      tail: i === opened || !next || next.side !== bubble.side || t < next.start,
    });
    bottom = top - metrics.gap * open;
  }

  // The header: the song's title (if `layout.header`) over "Today HH:MM".
  items.push({
    ...blank,
    key: "header",
    kind: "header",
    x: metrics.colX,
    y: bottom - metrics.headerH,
    w: metrics.colW,
    h: metrics.headerH,
    opacity: 1,
  });

  // A bubble sliding in never pokes below the window, and anything reaching
  // the top fades out by its top edge, so whatever shows is inside.
  const floor = size.height * 0.98;
  const fadeTop = size.height * FADE_TOP;
  const zone = size.height * FADE_ZONE;
  for (const item of items) {
    item.y = Math.min(item.y, floor - item.h);
    item.opacity *= smoothstep(fadeTop - zone, fadeTop + zone, item.y);
  }
  return items.filter((item) => item.opacity > 0.001);
}

/** How much of a pop is left (1 → 0 as it settles); none with reduced motion. */
function motionless(reducedMotion: boolean, settled: number): number {
  return reducedMotion ? 0 : 1 - easeEnter(settled);
}
