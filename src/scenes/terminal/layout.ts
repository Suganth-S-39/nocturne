// Terminal (PROMPT.md §10.5), the layout half. Each lyric line becomes a line
// of "code": its words joined with punctuation picked per line (when.the.stars,
// come.out;, call(me), hold { on }), staying readable. The characters type in
// at the singing's pace, each word's characters spread over the time it's
// sung. A red block cursor follows the last character: solid while typing,
// blinking every 530 ms when idle. The three lines before sit above, dimmer
// and blurrier, sliding up a row when a new line starts. Pure: every frame
// follows from `t`.
//
// Terminal Glyph (§10.6) adds two things: words that have an icon carry it
// (drawn just before the word, two columns wide), and every third lyric line
// is a plain `// comment` in the comment colour.

import { clamp, easeEnter, progress } from "../../engine/easing";
import { hash32 } from "../../engine/hash";
import { iconFor, type IconId } from "../../glyph/icons";
import type { Line } from "../../lyrics/types";
import { lastStartedAt } from "../wordTrack";

export type TokenKind = "word" | "punct" | "comment";

export interface CodeToken {
  text: string;
  kind: TokenKind;
  /** Terminal Glyph: the word's icon, drawn just before it. */
  icon?: IconId;
}

/** Columns an icon takes: the picture and a space. */
export const ICON_COLS = 2;

/** One lyric line as code, with the time each character appears. */
export interface CodeLine {
  /** Index into the lyrics' lines. */
  line: number;
  tokens: CodeToken[];
  /** Total characters (icons aren't characters: they appear with their word). */
  length: number;
  /** When character i appears (lyrics time), ascending. */
  times: number[];
  /** Terminal Glyph: a `// comment` line, all in the comment colour. */
  comment: boolean;
}

export const BLINK_MS = 530;
/** How long a typed character keeps the cursor solid. */
const TYPING_HOLD_MS = 160;
/** Typing speed limit, per character. */
const CHAR_MS = 70;
const SCROLL_MS = 320;
export const HISTORY = 3;

type Pattern = (words: string[]) => CodeToken[];

const word = (text: string): CodeToken => ({ text, kind: "word" });
const punct = (text: string): CodeToken => ({ text, kind: "punct" });

/** Words joined by a separator: when.the.stars */
function chain(words: string[], separator: string): CodeToken[] {
  return words.flatMap((w, i) => (i === 0 ? [word(w)] : [punct(separator), word(w)]));
}

const PATTERNS: Pattern[] = [
  (w) => chain(w, "."), // when.the.stars
  (w) => [...chain(w, "."), punct(";")], // come.out;
  (w) =>
    w.length === 1
      ? [word(w[0]), punct("()")]
      : [word(w[0]), punct("("), ...chain(w.slice(1), "."), punct(")")], // call(me)
  (w) =>
    w.length === 1
      ? [word(w[0]), punct(" {}")]
      : [word(w[0]), punct(" { "), ...chain(w.slice(1), " "), punct(" }")], // hold { on }
  (w) =>
    w.length === 1
      ? [word(w[0]), punct(";")]
      : [word(w[0]), punct("("), ...chain(w.slice(1), ", "), punct(");")], // say(you, stay);
];

/** Terminal Glyph's comment lines: the words as a sentence after `// `. */
const COMMENT: Pattern = (w) => [punct("// "), ...chain(w, " ")];

function withIcon(token: CodeToken): CodeToken {
  if (token.kind !== "word") return token;
  const icon = iconFor(token.text);
  return icon ? { ...token, icon } : token;
}

/** Words without the punctuation the code replaces (apostrophes stay). */
export function codeWords(text: string): string[] {
  return text
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, ""))
    .filter((w) => w.length > 0);
}

/**
 * The code for a line: the pattern is picked from the line's position, so
 * the same song always looks the same. Character times follow the words'.
 */
export function codeLine(
  line: Line,
  index: number,
  options: { comment?: boolean; icons?: boolean } = {},
): CodeLine {
  const texts = codeWords(line.words.map((w) => w.text).join(" "));
  const pattern = options.comment ? COMMENT : PATTERNS[hash32(index * 7 + 3) % PATTERNS.length];
  let tokens = texts.length > 0 ? pattern(texts) : [];
  if (options.icons) tokens = tokens.map(withIcon);

  // Each word's characters (with the punctuation just before it) type over
  // the time it's sung; trailing punctuation lands as the last word ends.
  const times: number[] = [];
  const words = line.words.filter((w) => codeWords(w.text).length > 0);
  let wordIndex = -1;
  let pending: number[] = [];
  const flush = (start: number, end: number) => {
    const span = Math.min(Math.max(end - start, 1), pending.length * CHAR_MS);
    pending.forEach((_, i) => times.push(start + ((i + 1) / pending.length) * span));
    pending = [];
  };
  for (const token of tokens) {
    if (token.kind === "word") {
      wordIndex += 1;
      for (let i = 0; i < token.text.length; i++) pending.push(0);
      const timing = words[Math.min(wordIndex, words.length - 1)] ?? line.words[0];
      flush(timing.start, timing.end);
    } else {
      for (let i = 0; i < token.text.length; i++) pending.push(0);
    }
  }
  if (pending.length > 0) {
    const lastEnd = words.length > 0 ? words[words.length - 1].end : line.end;
    flush(lastEnd, lastEnd + pending.length * CHAR_MS);
  }
  // Punctuation before a word was pushed with it; keep times ascending.
  for (let i = 1; i < times.length; i++) times[i] = Math.max(times[i], times[i - 1]);
  return { line: index, tokens, length: times.length, times, comment: options.comment === true };
}

export interface TerminalFrame {
  /** The line being typed (null before the first line and in long breaks). */
  current: CodeLine | null;
  /** Characters of it shown. */
  typed: number;
  /** Earlier lines, newest first, with their (continuous) depth: 1, 2, 3. */
  history: { code: CodeLine; depth: number }[];
  /** 0 → 1 while a new line arrives and the history slides up a row. */
  settle: number;
  cursorOn: boolean;
  /** Title card visibility before the first line. */
  intro: number;
}

/**
 * Builds every line's code once per song. Terminal Glyph (`glyph`): icons on
 * words, and every third lyric line a comment.
 */
export function codeLines(lines: Line[], options: { glyph?: boolean } = {}): (CodeLine | null)[] {
  let lyric = 0;
  return lines.map((line, i) => {
    if (line.kind !== "lyric") return null;
    const comment = options.glyph === true && lyric % 3 === 2;
    lyric += 1;
    return codeLine(line, i, { comment, icons: options.glyph });
  });
}

export function terminalFrame(
  lines: Line[],
  codes: readonly (CodeLine | null)[],
  t: number,
  options: { showIntro: boolean; reducedMotion: boolean },
): TerminalFrame {
  const at = lastStartedAt(lines, t);
  const first = lines.findIndex((line) => line.kind === "lyric");
  const intro = options.showIntro && (at < 0 || at < first) ? 1 : 0;

  const current = at >= 0 ? (codes[at] ?? null) : null;
  let typed = 0;
  let lastTyped = -Infinity;
  if (current) {
    for (const time of current.times) {
      if (time > t) break;
      typed += 1;
      lastTyped = time;
    }
  }

  // The lines before, sliding up a row as a new line starts.
  const lineStart = at >= 0 ? lines[at].start : 0;
  const settle = options.reducedMotion ? 1 : easeEnter(progress(t, lineStart, SCROLL_MS));
  const history: TerminalFrame["history"] = [];
  let depth = current ? 0 : 0;
  for (let i = at - (current ? 1 : 0); i >= 0 && history.length < HISTORY + 1; i--) {
    const code = codes[i];
    if (!code) continue;
    depth += 1;
    history.push({ code, depth: depth - (current ? 1 - settle : 0) });
  }

  // Solid while typing; afterwards blink, counted from the last keystroke.
  const typing = current !== null && (typed < current.length || t - lastTyped < TYPING_HOLD_MS);
  const idleSince = current && typed > 0 ? lastTyped : lineStart;
  const cursorOn =
    typing || options.reducedMotion || Math.floor((t - idleSince) / BLINK_MS) % 2 === 0;

  return {
    current,
    typed,
    history: history.filter((h) => h.depth <= HISTORY + 0.999),
    cursorOn,
    settle: current ? settle : 1,
    intro: clamp(intro, 0, 1),
  };
}

/** The first `chars` characters of a code line, as tokens. */
export function typedTokens(code: CodeLine, chars: number): CodeToken[] {
  const out: CodeToken[] = [];
  let left = chars;
  for (const token of code.tokens) {
    if (left <= 0) break;
    out.push(piece(token.text.slice(0, left), token.kind, token.icon));
    left -= token.text.length;
  }
  return out;
}

function piece(text: string, kind: TokenKind, icon: IconId | undefined): CodeToken {
  return icon ? { text, kind, icon } : { text, kind };
}

/**
 * Splits a line's tokens into rows of at most `cols` columns, like a
 * terminal's soft wrap. Rows break between tokens (so after the code
 * punctuation, keeping words whole, each with its icon); only a word longer
 * than a whole row is cut. Characters are never dropped, so typing positions
 * still line up.
 */
export function wrapTokens(tokens: CodeToken[], cols: number): CodeToken[][] {
  const width = Math.max(4, Math.floor(cols));
  const rows: CodeToken[][] = [[]];
  let used = 0;
  const newRow = () => {
    rows.push([]);
    used = 0;
  };
  for (const token of tokens) {
    let rest = token.text;
    // A cut word keeps its icon on the first piece.
    let icon = token.icon;
    while (rest.length > 0) {
      const extra = icon ? ICON_COLS : 0;
      const room = width - used;
      if (rest.length + extra <= room) {
        rows[rows.length - 1].push(piece(rest, token.kind, icon));
        used += rest.length + extra;
        break;
      }
      if (used > 0 && (rest.length + extra <= width || room - extra < 1)) {
        newRow();
        continue;
      }
      // Longer than a row: cut it.
      const take = room - extra;
      rows[rows.length - 1].push(piece(rest.slice(0, take), token.kind, icon));
      rest = rest.slice(take);
      icon = undefined;
      newRow();
    }
  }
  return rows.filter((row, i) => row.length > 0 || i === 0);
}

/** Columns a row of tokens takes: characters, plus two per icon. */
export function rowLength(row: CodeToken[]): number {
  return row.reduce((n, token) => n + token.text.length + (token.icon ? ICON_COLS : 0), 0);
}
