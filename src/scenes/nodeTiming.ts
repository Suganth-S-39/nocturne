// Timing shared by the styles where each word lights up a node (Branches,
// Constellation, Web). A word appears the moment it starts (the director
// already runs 120 ms ahead of the voice), so it's readable as it's sung, and
// quick words appear quicker. One word is lit at a time: the one before dims
// as fast as the next one arrives. Pure.

import { clamp, easeEnter, easeInOut, progress } from "../engine/easing";

/** The thread or branch to a word draws out over this (quicker for quick words). */
export const GROW_MS = 220;
const GROW_MIN_MS = 120;
/** The node and its label fade in over this, together with the thread. */
const SHOW_MS = 150;
const SHOW_MIN_MS = 80;
/** Dimming after a node's turn: at most this, at least DIM_MIN_MS. */
export const DIM_MS = 420;
const DIM_MIN_MS = 160;
/** A word stays lit at most this long after it ends. */
export const HOLD_MS = 1200;

/** How long a node's turn lasts (an endless one counts as GROW_MS). */
export function turnOf(node: { start: number; until: number }): number {
  const turn = node.until - node.start;
  return Number.isFinite(turn) ? turn : GROW_MS;
}

/** How long a node takes to dim: as long as the next node's turn, within limits. */
export function dimBefore(next: { start: number; until: number } | undefined): number {
  return next && Number.isFinite(next.until)
    ? clamp(next.until - next.start, DIM_MIN_MS, DIM_MS)
    : DIM_MS;
}

/** How lit a node is at `t`: 1 during its turn, then dimming. */
export function litAt(node: { until: number; dim: number }, t: number): number {
  return 1 - easeInOut(progress(t, node.until, node.dim));
}

/**
 * 0 → 1 as a node's thread draws out (`grow`) and as the node and its label
 * appear (`show`), both from the moment it starts.
 */
export function appearAt(
  node: { start: number; until: number },
  t: number,
  reducedMotion: boolean,
): { grow: number; show: number } {
  const turn = turnOf(node);
  const grow = clamp(turn * 0.8, GROW_MIN_MS, GROW_MS);
  const show = clamp(turn * 0.5, SHOW_MIN_MS, SHOW_MS);
  if (reducedMotion) return { grow: 1, show: progress(t, node.start, show) };
  return {
    grow: easeEnter(progress(t, node.start, grow)),
    show: easeEnter(progress(t, node.start, show)),
  };
}
