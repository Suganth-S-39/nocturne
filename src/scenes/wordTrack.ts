// The song's words in one flat list, prepared once per song for the scenes
// that show a word at a time (Lens, Glyph, and later styles). Each word knows
// its line and when the next one starts; each line knows the latest long
// break at or before it, which is how scenes clear the screen in a break.
// Pure, so scenes built on it stay deterministic functions of time.

import type { Line } from "../lyrics/types";

export interface TrackWord {
  /** Position in the song's word sequence. */
  key: number;
  /** Index into the lines. */
  line: number;
  text: string;
  start: number;
  end: number;
  /** When the next word starts (Infinity for the last). */
  next: number;
  /** 0..1, from the timing model (longer content words score higher). */
  emphasis: number;
}

export interface WordTrack {
  words: TrackWord[];
  lines: Line[];
  /** For each line, the latest gap line at or before it (−1: none). */
  gapAtOrBefore: Int32Array;
}

export function prepareWords(lines: Line[]): WordTrack {
  const collected: Omit<TrackWord, "key" | "next">[] = [];
  lines.forEach((line, i) => {
    if (line.kind !== "lyric") return;
    for (const word of line.words) {
      collected.push({
        line: i,
        text: word.text,
        start: word.start,
        end: word.end,
        emphasis: word.emphasis,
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

/** Index of the last item whose `start` is at or before `t` (−1 if none). */
export function lastStartedAt(items: readonly { start: number }[], t: number): number {
  let lo = 0;
  let hi = items.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** The long break being played at `t`, if any, with its line index. */
export function gapAt(
  track: WordTrack,
  t: number,
): { line: number; start: number; end: number } | null {
  const at = lastStartedAt(track.lines, t);
  if (at < 0) return null;
  const line = track.lines[at];
  return line.kind === "gap" ? { line: at, start: line.start, end: line.end } : null;
}

/**
 * Whether word `key` was cleared by a long break before `t`'s line: scenes
 * don't show words from before the latest break once it has started.
 */
export function clearedByBreak(track: WordTrack, key: number, t: number): boolean {
  const at = lastStartedAt(track.lines, t);
  if (at < 0) return false;
  const latestGap = track.gapAtOrBefore[at];
  return latestGap >= 0 && track.words[key].line < latestGap && track.lines[at].kind !== "gap";
}
