// Glyph (PROMPT.md §10.3), the layout half: a centred stack of the last four
// words at lyrics time `t`, newest at the bottom, each with its icon (if it
// has one) to its left. The word being sung sits in a white tape box; the one
// before it keeps white text for a moment; older ones turn secondary and
// drift up as new words push the stack. The current word's icon also shows
// huge and faint behind the stack. Pure, so frames depend only on `t`.

import { clamp, easeEnter, easeExit, progress, smoothstep } from "../../engine/easing";
import { randomIn } from "../../engine/hash";
import { iconFor, type IconId } from "../../glyph/icons";
import { clearedByBreak, gapAt, lastStartedAt, type WordTrack } from "../wordTrack";

/** Rows shown: the current word and three before it. */
const SHOWN = 4;
/** Row pitch in base sizes. */
export const ROW = 1.22;
const ENTER_MIN_MS = 180;
export const ENTER_MAX_MS = 360;
/** The previous word's box fades over this long. */
const BOX_OUT_MS = 260;
const GAP_HOLD_MS = 700;
const GAP_FADE_MS = 800;
const GHOST_IN_MS = 450;
const GHOST_OUT_MS = 300;
/** Ghost opacity at its strongest (spec: 8 %). */
export const GHOST_OPACITY = 0.08;

export interface GlyphWord {
  key: number;
  text: string;
  icon: IconId | null;
  /** Row top, in base sizes, relative to the newest row (0); older rows < 0. */
  y: number;
  /** Small rise while arriving (base sizes). */
  rise: number;
  opacity: number;
  /** Tape box visibility (current word). */
  box: number;
  /** 0 = primary text, 1 = secondary. */
  dim: number;
  /** The box's tilt, degrees. */
  rotate: number;
}

export interface GlyphFrame {
  words: GlyphWord[];
  ghost: { icon: IconId; key: number; opacity: number } | null;
  intro: number;
  interlude: number;
}

/** Icons for every word, computed once per song. */
export function wordIcons(track: WordTrack): (IconId | null)[] {
  return track.words.map((word) => iconFor(word.text));
}

export function glyphFrame(
  track: WordTrack,
  icons: readonly (IconId | null)[],
  t: number,
  options: { showIntro: boolean; reducedMotion: boolean },
): GlyphFrame {
  const { words } = track;
  const current = lastStartedAt(words, t);
  let intro = 0;
  if (options.showIntro) {
    intro = words.length === 0 ? 1 : 1 - smoothstep(words[0].start - 600, words[0].start - 100, t);
  }
  if (current < 0) return { words: [], ghost: null, intro, interlude: 0 };

  const gap = gapAt(track, t);
  const gapFade = gap ? 1 - easeExit(progress(t, gap.start + GAP_HOLD_MS, GAP_FADE_MS)) : 1;
  let interlude = 0;
  if (gap) {
    const shown = gap.start + GAP_HOLD_MS + GAP_FADE_MS;
    interlude =
      smoothstep(shown, shown + 600, t) *
      (1 - smoothstep(gap.end - 900, gap.end - 300, t)) *
      (0.75 + 0.25 * Math.cos(((t - shown) / 2600) * 2 * Math.PI));
  }

  // Which words are on screen, oldest first.
  const keys: number[] = [];
  for (let key = current; key >= 0 && keys.length < SHOWN + 1; key--) {
    if (clearedByBreak(track, key, t)) break;
    keys.unshift(key);
  }
  const entered = keys.map((key) => {
    const word = words[key];
    const duration = clamp(word.next - word.start, ENTER_MIN_MS, ENTER_MAX_MS);
    return progress(t, word.start, duration);
  });
  const eased = entered.map((p) => (options.reducedMotion ? 1 : easeEnter(p)));

  // While the newest word arrives, the stack still owes it a row.
  let y = (1 - eased[eased.length - 1]) * ROW;
  let depth = 0;
  const result: GlyphWord[] = [];
  for (let i = keys.length - 1; i >= 0; i--) {
    const key = keys[i];
    if (i < keys.length - 1) {
      y -= ROW;
      depth += eased[i + 1];
    }
    const fadeIn = smoothstep(0, 0.35, entered[i]);
    const opacity = fadeIn * (1 - smoothstep(SHOWN - 1, SHOWN - 0.2, depth)) * gapFade;
    if (opacity <= 0.001) continue;
    const next = words[key + 1];
    const boxOut = next && next.start <= t ? progress(t, next.start, BOX_OUT_MS) : 0;
    result.push({
      key,
      text: words[key].text,
      icon: icons[key] ?? null,
      y,
      rise: options.reducedMotion ? 0 : (1 - eased[i]) * 0.35,
      opacity,
      box: fadeIn * (1 - boxOut),
      dim: smoothstep(1, 2, depth),
      rotate: randomIn(key, 5, -2, 2),
    });
  }

  let ghost: GlyphFrame["ghost"] = null;
  const icon = icons[current];
  if (icon) {
    const next = words[current + 1];
    const out = next && next.start <= t ? progress(t, next.start, GHOST_OUT_MS) : 0;
    const opacity =
      GHOST_OPACITY *
      smoothstep(0, 1, progress(t, words[current].start, GHOST_IN_MS)) *
      (1 - out) *
      gapFade;
    if (opacity > 0.0005) ghost = { icon, key: current, opacity };
  }

  return { words: result, ghost, intro, interlude };
}
