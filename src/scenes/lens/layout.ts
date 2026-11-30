// Lens (PROMPT.md §10.2), the layout half: which words sit in the stack at
// lyrics time `t`, how far the stack still has to scroll, and how strong the
// lens is. Pure, like Drift Wall's layout, so every frame follows from `t`.
//
// The stack is the word being sung with up to three words either side
// (rendered once per word into a texture), scrolling up by one row as each
// new word starts while the lens "pulses" (0.42 → 0.54 → 0.42 over 300 ms;
// the spec suggests 0.35 → 0.5, tuned stronger so the bulge reads clearly).
// Several quick words in a row scroll several rows; long breaks clear the
// stack and show a breathing ♪ instead.

import { clamp, easeEnter, easeExit, progress, smoothstep } from "../../engine/easing";
import { clearedByBreak, gapAt, lastStartedAt, type WordTrack } from "../wordTrack";

export const SLOTS = 3;
export const SCROLL_MS = 300;
const SCROLL_MIN_MS = 150;
export const BASE_STRENGTH = 0.42;
export const PULSE_STRENGTH = 0.12;
const GAP_HOLD_MS = 700;
const GAP_FADE_MS = 700;

export type SlotRole = "past" | "current" | "next";

export interface LensSlot {
  /** Rows from the centre: −3 (oldest) … +3. */
  offset: number;
  key: number;
  text: string;
  role: SlotRole;
}

export interface LensFrame {
  /** The word being sung (−1 before the first). */
  current: number;
  /** What the texture shows; the scene re-renders when this changes. */
  slots: LensSlot[];
  /** Rows the stack is still below its resting place (0 when settled). */
  scroll: number;
  /** Lens strength, pulse included. */
  strength: number;
  /** Visibility of the words (fades out in long breaks). */
  words: number;
  /** Title card visibility, before the first word. */
  intro: number;
  /** The ♪ in a long break (already breathing). */
  interlude: number;
}

export function lensFrame(
  track: WordTrack,
  t: number,
  options: { showIntro: boolean; reducedMotion: boolean },
): LensFrame {
  const { words } = track;
  const current = lastStartedAt(words, t);
  let intro = 0;
  if (options.showIntro) {
    intro = words.length === 0 ? 1 : 1 - smoothstep(words[0].start - 600, words[0].start - 100, t);
  }
  if (current < 0) {
    return {
      current,
      slots: [],
      scroll: 0,
      strength: BASE_STRENGTH,
      words: 0,
      intro,
      interlude: 0,
    };
  }

  const slots: LensSlot[] = [];
  for (let offset = -SLOTS; offset <= SLOTS; offset++) {
    const key = current + offset;
    if (key < 0 || key >= words.length) continue;
    if (offset < 0 && clearedByBreak(track, key, t)) continue;
    // Upcoming words only from the same line or the next one.
    if (offset > 0 && words[key].line > words[current].line + 1) continue;
    const role: SlotRole = offset < 0 ? "past" : offset === 0 ? "current" : "next";
    slots.push({ offset, key, text: words[key].text, role });
  }

  // Each recent word still owes part of its one-row scroll.
  let scroll = 0;
  let pulse = 0;
  for (let key = current; key >= 0 && key > current - 4; key--) {
    const word = words[key];
    const duration = clamp(word.next - word.start, SCROLL_MIN_MS, SCROLL_MS);
    const p = progress(t, word.start, duration);
    if (p >= 1) break;
    scroll += 1 - easeEnter(p);
    if (key === current) pulse = Math.sin(Math.PI * progress(t, word.start, SCROLL_MS));
  }
  if (options.reducedMotion) {
    scroll = 0;
    pulse = 0;
  }

  const gap = gapAt(track, t);
  const fade = gap ? 1 - easeExit(progress(t, gap.start + GAP_HOLD_MS, GAP_FADE_MS)) : 1;
  let interlude = 0;
  if (gap) {
    // The ♪ comes in once the words have gone.
    const shown = gap.start + GAP_HOLD_MS + GAP_FADE_MS;
    interlude =
      smoothstep(shown, shown + 600, t) *
      (1 - smoothstep(gap.end - 900, gap.end - 300, t)) *
      (0.75 + 0.25 * Math.cos(((t - shown) / 2600) * 2 * Math.PI));
  }

  return {
    current,
    slots,
    scroll: Math.min(scroll, SLOTS),
    strength: BASE_STRENGTH + PULSE_STRENGTH * pulse,
    words: fade,
    intro,
    interlude,
  };
}

/** A key that changes exactly when the texture's content must be redrawn. */
export function slotsKey(frame: LensFrame): string {
  return frame.slots.map((s) => `${s.offset}:${s.key}`).join(",");
}
