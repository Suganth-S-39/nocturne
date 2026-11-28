// Drift Wall (PROMPT.md §10.1), the layout half: where every word on the
// wall is at lyrics time `t`, as a pure function of `t` and the lyrics. The
// scene (DriftWallScene.ts) only copies the result into the DOM, so seeking,
// pausing or starting mid-song always shows exactly the right frame.
//
// Words land one at a time and stack upward: the newest at the bottom, each
// arrival pushing the older ones up a row. A word slides in from the right,
// slightly in front of the wall, and settles. The word being sung sits on a
// tape label; the one before it stays white, older ones turn secondary and
// fade out after about five rows. A long instrumental break clears the wall
// and shows a small breathing mark until the singing returns. Units are ems
// of the scene's base font size, so the layout scales with the window.

import { clamp, easeEnter, easeExit, progress, smoothstep } from "../../engine/easing";
import { random01, randomIn } from "../../engine/hash";
import type { Line } from "../../lyrics/types";

/** Row pitch as a share of each word's font size (rows overlap a little). */
export const ROW_EM = 0.98;
/** How far rows swing left and right of the anchor (the loose zig-zag). */
export const ZIG_EM = 0.75;
/** Where a word starts its entrance: to the right and in front of the wall. */
export const ENTER_X_EM = 2.6;
export const ENTER_Z_EM = 2.2;
/** Entrance length: the time to the next word, kept within these bounds. */
export const ENTER_MIN_MS = 200;
export const ENTER_MAX_MS = 400;
/** Rows deeper than this have faded out completely. */
export const VISIBLE_DEPTH = 5.6;
/** How many earlier words can still be on the wall. */
const WINDOW = 8;
/** A long break lets the last word breathe, then clears the wall. */
export const GAP_HOLD_MS = 700;
export const GAP_FADE_MS = 900;
/** The title card fades out just before the first word. */
const INTRO_FADE_MS = 500;

/** One word of the song, ready for the wall. */
export interface WallWord {
  /** Position in the song's word sequence: the element's identity. */
  key: number;
  /** Index into the lines. */
  line: number;
  text: string;
  start: number;
  /** When the next word starts (Infinity for the last word). */
  next: number;
  /** Relative font size from emphasis: 0.8–1.6. */
  size: number;
  /** Text width in ems at size 1 (measured once by the scene). */
  width: number;
}

/** The lyrics prepared once per song for `wallFrame`. */
export interface WallTrack {
  words: WallWord[];
  lines: Line[];
  /** For each line, the index of the latest gap line at or before it (−1: none). */
  gapAtOrBefore: Int32Array;
}

export function prepareWall(lines: Line[], measure: (text: string) => number): WallTrack {
  const collected: Omit<WallWord, "key" | "next">[] = [];
  lines.forEach((line, i) => {
    if (line.kind !== "lyric") return;
    for (const word of line.words) {
      collected.push({
        line: i,
        text: word.text,
        start: word.start,
        size: 0.8 + 0.8 * word.emphasis,
        width: measure(word.text),
      });
    }
  });
  collected.sort((a, b) => a.start - b.start);
  const words = collected.map((word, key) => ({
    ...word,
    key,
    next: collected[key + 1]?.start ?? Infinity,
  }));
  const gapAtOrBefore = new Int32Array(lines.length);
  let lastGap = -1;
  lines.forEach((line, i) => {
    if (line.kind === "gap") lastGap = i;
    gapAtOrBefore[i] = lastGap;
  });
  return { words, lines, gapAtOrBefore };
}

/** One word's state for a frame. Lengths are in ems of the base font size. */
export interface WordFrame {
  key: number;
  text: string;
  /** Font size relative to the base (emphasis, shrunk to fit if needed). */
  size: number;
  /** From the anchor: x to the word's left edge, y to its row's top. */
  x: number;
  y: number;
  /** Toward the viewer. */
  z: number;
  /** Degrees. */
  rotate: number;
  opacity: number;
  /** Tape label visibility; the text turns dark ink with it. */
  label: number;
  labelRotate: number;
  /** 0 = primary (white) text, 1 = secondary. */
  dim: number;
}

export interface WallFrame {
  words: WordFrame[];
  /** Title card visibility, before the first word. */
  intro: number;
  /** Interlude mark visibility during a long break (already breathing). */
  interlude: number;
}

export interface WallOptions {
  /** Show the title card before the first word (not for the demo loop). */
  showIntro: boolean;
  /** No sliding or scrolling: words fade in place. */
  reducedMotion: boolean;
  /** The widest a word may be, in ems; longer words shrink to fit. */
  maxWidth: number;
}

/** The wall at lyrics time `t`. */
export function wallFrame(track: WallTrack, t: number, options: WallOptions): WallFrame {
  const { words, lines } = track;
  const current = lastStartedAt(words, t);
  const intro = introVisibility(words, t, options.showIntro);
  if (current < 0) return { words: [], intro, interlude: 0 };

  // Long breaks clear the wall: words sung before the latest break are gone,
  // and inside a break everything fades out after a short hold.
  const at = lineAt(lines, t);
  const gap = at >= 0 && lines[at].kind === "gap" ? lines[at] : null;
  const clearedBy = at < 0 ? -1 : track.gapAtOrBefore[gap ? Math.max(0, at - 1) : at];
  const sectionLine = gap && at === 0 ? -1 : clearedBy;
  let first = current;
  while (first > 0 && current - first < WINDOW && words[first - 1].line > sectionLine) first -= 1;
  const gapFade = gap ? 1 - easeExit(progress(t, gap.start + GAP_HOLD_MS, GAP_FADE_MS)) : 1;
  const interlude = gap ? interludeVisibility(gap, t) : 0;

  const count = current - first + 1;
  const entered = new Array<number>(count);
  const eased = new Array<number>(count);
  const sizes = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    const word = words[first + i];
    const duration = clamp(word.next - word.start, ENTER_MIN_MS, ENTER_MAX_MS);
    entered[i] = progress(t, word.start, duration);
    eased[i] = easeEnter(entered[i]);
    sizes[i] = fittedSize(word, options.maxWidth);
  }
  const row = (i: number) => sizes[i] * ROW_EM;
  const motion = options.reducedMotion ? 0 : 1;

  // A landing word pushes the stack up by the row above it, gradually: until
  // it has settled, the stack still owes it part of that room. (The first
  // word after a break just rises half a row.)
  let lag = 0;
  for (let i = 0; i < count; i++) {
    const key = first + i;
    const opensSection = key === 0 || words[key - 1].line <= sectionLine;
    const room = opensSection
      ? row(i) * 0.5
      : i > 0
        ? row(i - 1)
        : fittedSize(words[key - 1], options.maxWidth) * ROW_EM;
    lag += (1 - eased[i]) * room * motion;
  }

  const result: WordFrame[] = [];
  let y = lag;
  let depth = 0;
  for (let i = count - 1; i >= 0; i--) {
    const word = words[first + i];
    if (i < count - 1) {
      y -= row(i);
      depth += eased[i + 1];
    }
    const behind = 1 - eased[i];
    const opacity =
      smoothstep(0, 0.3, entered[i]) *
      (1 - smoothstep(VISIBLE_DEPTH - 1.4, VISIBLE_DEPTH, depth)) *
      gapFade;
    if (opacity <= 0.001) continue;
    result.push({
      key: word.key,
      text: word.text,
      size: sizes[i],
      x: zigzag(word.key) + behind * ENTER_X_EM * motion,
      y,
      z: behind * ENTER_Z_EM * motion,
      rotate: randomIn(word.key, 2, -1.6, 1.6),
      opacity,
      label: smoothstep(0.15, 0.55, entered[i]) * (1 - smoothstep(0.1, 0.9, depth)),
      labelRotate: randomIn(word.key, 3, -2, 2),
      dim: smoothstep(1, 2, depth),
    });
  }
  return { words: result, intro, interlude };
}

/** The word's size from emphasis, shrunk if it would be wider than `maxWidth` ems. */
function fittedSize(word: WallWord, maxWidth: number): number {
  return word.size * Math.min(1, maxWidth / Math.max(1e-6, word.width * word.size));
}

/** Rows alternate sides of the anchor by a random amount: a loose zig-zag. */
export function zigzag(key: number): number {
  const side = key % 2 === 0 ? -1 : 1;
  return ZIG_EM * (0.5 * side + 0.5 * (2 * random01(key, 1) - 1));
}

/** Index of the last word that has started by `t` (−1 if none). */
function lastStartedAt(words: WallWord[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Index of the line in play at `t` (−1 before the first). */
function lineAt(lines: Line[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

function introVisibility(words: WallWord[], t: number, show: boolean): number {
  if (!show) return 0;
  if (words.length === 0) return 1;
  const first = words[0].start;
  return 1 - smoothstep(first - INTRO_FADE_MS - 100, first - 100, t);
}

/** Fades in once the wall has cleared, breathes, and leaves before the singing. */
function interludeVisibility(gap: Line, t: number): number {
  const shown = gap.start + GAP_HOLD_MS + GAP_FADE_MS * 0.6;
  const fadeIn = smoothstep(shown, shown + 600, t);
  const fadeOut = 1 - smoothstep(gap.end - 900, gap.end - 300, t);
  const breath = 0.72 + 0.28 * Math.cos(((t - shown) / 2600) * 2 * Math.PI);
  return fadeIn * fadeOut * breath;
}
