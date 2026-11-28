// Builds the timed lyrics document (PROMPT.md §7) from the lines the Rust
// side parsed, and finds the line and word being sung at a given moment.
//
// LRC gives a start time per line. Words are estimated: a line is sung over
// min(time until the next line, 350 ms × syllables + 400 ms), at least
// 600 ms, split across its words by syllable count, with a short breath after
// , ; — . Enhanced LRC word tags give exact times instead. Silences of 5 s or
// more become "gap" lines (instrumental breaks); lines of only ♪ are breaks.
// Plain (unsynced) lyrics are spread gently across the song.

import { emphasis, pausesAfter, splitWords, syllables } from "./text";
import type { LrcLine, Line, LyricsDoc, LyricsPayload, Word } from "./types";

/**
 * Visuals start this long before a word (or line) is sung, so their entrance
 * lands on the voice instead of after it (PROMPT.md §8.1). It also hides the
 * ~120 ms highlight fade, which otherwise made words read late.
 */
export const ANTICIPATION_MS = 120;

export const SYLLABLE_MS = 350;
export const LINE_EXTRA_MS = 400;
export const MIN_LINE_MS = 600;
export const GAP_MIN_MS = 5_000;
/** The breath after , ; — is worth this many syllables. */
export const PAUSE_SYLLABLES = 0.6;
/** How long the last line lasts when the song length is unknown. */
export const LAST_LINE_MS = 6_000;
/** Unsynced lyrics start after this share of the song and end before this one. */
export const UNSYNCED_START = 0.08;
export const UNSYNCED_END = 0.92;

/** Lines that are only ♪, dots or dashes are instrumental markers. */
const MARKER = /^[\s♪♫♬♩・.…\-–—*~]*$/u;

/** The timed document for a "found" payload; null for any other status. */
export function buildLyricsDoc(
  payload: LyricsPayload,
  durationMs: number | null,
): LyricsDoc | null {
  if (payload.status !== "found" || payload.source === null) return null;
  const lines = payload.synced
    ? timeSynced(payload.lines, durationMs)
    : timeUnsynced(payload.plain ?? "", durationMs);
  if (lines.length === 0) return null;
  const lyricEntries = payload.lines.filter((line) => !MARKER.test(line.text));
  const exact =
    payload.synced &&
    lyricEntries.length > 0 &&
    lyricEntries.every((line) => line.words !== null && line.words.length > 0);
  return {
    trackKey: payload.trackKey,
    lyricsKey: payload.lyricsKey,
    synced: payload.synced,
    wordTiming: exact ? "exact" : "estimated",
    offsetMs: payload.offsetMs,
    lines,
    source: payload.source,
  };
}

/** Times LRC lines: each line's window ends where the next entry starts. */
export function timeSynced(entries: LrcLine[], durationMs: number | null): Line[] {
  const lyrics: Line[] = [];
  entries.forEach((entry, i) => {
    if (MARKER.test(entry.text)) return;
    const next = entries[i + 1];
    const windowEnd = next
      ? next.startMs
      : durationMs !== null && durationMs > entry.startMs
        ? durationMs
        : entry.startMs + LAST_LINE_MS;
    lyrics.push(
      entry.words && entry.words.length > 0
        ? exactLine(entry, windowEnd)
        : estimatedLine(entry.text, entry.startMs, windowEnd - entry.startMs),
    );
  });
  return withGaps(lyrics);
}

/** Spreads plain lyrics across the song: an estimated pace, not real sync. */
export function timeUnsynced(plain: string, durationMs: number | null): Line[] {
  const rows: { text: string; weight: number; breakBefore: boolean }[] = [];
  let breakPending = false;
  for (const raw of plain.split(/\r?\n/)) {
    const text = raw.trim();
    if (!text || MARKER.test(text)) {
      breakPending = rows.length > 0;
      continue;
    }
    const weight = splitWords(text).reduce((sum, t) => sum + syllables(t.text), 0) + 2;
    rows.push({ text, weight, breakBefore: breakPending });
    breakPending = false;
  }
  if (rows.length === 0) return [];
  const STANZA_BREAK = 4;
  const totalWeight = rows.reduce(
    (sum, r) => sum + r.weight + (r.breakBefore ? STANZA_BREAK : 0),
    0,
  );
  const start = durationMs !== null ? durationMs * UNSYNCED_START : 0;
  const end =
    durationMs !== null ? durationMs * UNSYNCED_END : start + (totalWeight * SYLLABLE_MS * 4) / 3;
  const unit = (end - start) / totalWeight;
  const lines: Line[] = [];
  let cursor = start;
  for (const row of rows) {
    if (row.breakBefore) cursor += STANZA_BREAK * unit;
    const window = row.weight * unit;
    lines.push(estimatedLine(row.text, cursor, window));
    cursor += window;
  }
  return lines;
}

/** Words from enhanced-LRC tags: each ends where the next begins. */
function exactLine(entry: LrcLine, windowEnd: number): Line {
  const tags = entry.words ?? [];
  const spacing = spacingFromText(
    entry.text,
    tags.map((w) => w.text),
  );
  const words: Word[] = tags.map((tag, j) => {
    const nextStart = tags[j + 1]?.startMs;
    const fallbackEnd = Math.min(windowEnd, tag.startMs + syllables(tag.text) * SYLLABLE_MS);
    const end = nextStart ?? entry.endMs ?? fallbackEnd;
    return {
      text: tag.text,
      start: tag.startMs,
      end: Math.max(end, tag.startMs + 1),
      emphasis: emphasis(tag.text, j === tags.length - 1),
      spaceAfter: spacing[j],
    };
  });
  return {
    start: Math.min(entry.startMs, words[0].start),
    end: words[words.length - 1].end,
    text: entry.text,
    words,
    kind: "lyric",
  };
}

/** Estimated word timing for one line sung from `start` within `window` ms. */
function estimatedLine(text: string, start: number, window: number): Line {
  const tokens = splitWords(text.replace(/\n/g, " "));
  const counts = tokens.map((t) => syllables(t.text));
  const total = counts.reduce((a, b) => a + b, 0);
  const span = Math.max(
    0,
    Math.min(window, Math.max(MIN_LINE_MS, SYLLABLE_MS * total + LINE_EXTRA_MS)),
  );
  const pauses: number[] = tokens.map((t, j) =>
    j < tokens.length - 1 && pausesAfter(t.text) ? PAUSE_SYLLABLES : 0,
  );
  const weight = total + pauses.reduce((a, b) => a + b, 0);
  const unit = weight > 0 ? span / weight : 0;
  let cursor = start;
  const words: Word[] = tokens.map((token, j) => {
    const wordStart = cursor;
    const wordEnd = cursor + counts[j] * unit;
    cursor = wordEnd + pauses[j] * unit;
    return {
      text: token.text,
      start: wordStart,
      end: wordEnd,
      emphasis: emphasis(token.text, j === tokens.length - 1),
      spaceAfter: token.spaceAfter,
    };
  });
  return { start, end: start + span, text, words, kind: "lyric" };
}

/** Inserts a "gap" line wherever 5 s or more pass between two lyric lines. */
function withGaps(lines: Line[]): Line[] {
  const out: Line[] = [];
  lines.forEach((line, i) => {
    out.push(line);
    const next = lines[i + 1];
    if (next && next.start - line.end >= GAP_MIN_MS) {
      out.push({ start: line.end, end: next.start, text: "", words: [], kind: "gap" });
    }
  });
  return out;
}

/** For exact words: whether the original text had a space after each one. */
function spacingFromText(text: string, words: string[]): boolean[] {
  let at = 0;
  return words.map((word) => {
    const found = text.indexOf(word, at);
    if (found < 0) return true;
    at = found + word.length;
    return /\s/u.test(text.charAt(at));
  });
}

export interface Position {
  /** Index into `lines`, −1 before the first line. */
  line: number;
  /** Index into that line's words, −1 before its first word. */
  word: number;
}

/** The line and word being sung at lyrics time `t` (binary search). */
export function locate(lines: Line[], t: number): Position {
  let lo = 0;
  let hi = lines.length - 1;
  let line = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= t) {
      line = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (line < 0) return { line: -1, word: -1 };
  let word = -1;
  for (const [j, w] of lines[line].words.entries()) {
    if (w.start > t) break;
    word = j;
  }
  return { line, word };
}
