// Text helpers for word timing (PROMPT.md §7): splitting a lyric line into
// words with the browser's word segmenter (so Hindi, Tamil, Japanese, Korean
// and Chinese split correctly), estimating syllables, and scoring how much
// emphasis a word deserves.

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Punctuation that belongs to the word after it: (oh  “stay  ¿qué */
const OPENING = /^[([{“‘"'«¿¡]+$/u;
const WHITESPACE = /^\s+$/u;

export interface Token {
  /** Display text, punctuation attached. */
  text: string;
  /** Whether whitespace followed it in the line. */
  spaceAfter: boolean;
}

/**
 * Splits a line into display words. Punctuation stays with its word
 * ("rain," "(oh)" "di?"); a dash between spaces joins the word before it.
 */
export function splitWords(line: string): Token[] {
  const tokens: Token[] = [];
  let pending = ""; // opening punctuation waiting for its word
  let afterSpace = true;
  for (const { segment, isWordLike } of wordSegmenter.segment(line)) {
    if (WHITESPACE.test(segment)) {
      afterSpace = true;
      const last = tokens.at(-1);
      if (last) last.spaceAfter = true;
    } else if (isWordLike) {
      tokens.push({ text: pending + segment, spaceAfter: false });
      pending = "";
      afterSpace = false;
    } else if (OPENING.test(segment) || tokens.length === 0) {
      pending += segment;
    } else {
      const last = tokens[tokens.length - 1];
      last.text += (afterSpace ? " " : "") + segment;
      last.spaceAfter = false;
      afterSpace = false;
    }
  }
  if (pending) {
    const last = tokens.at(-1);
    if (last) last.text += (last.spaceAfter ? " " : "") + pending;
    else tokens.push({ text: pending, spaceAfter: false });
  }
  return tokens;
}

const LATIN = /\p{Script=Latin}/u;

/**
 * Estimated syllables in a word. Latin script: vowel groups, minus a silent
 * final "e". Other scripts: one per grapheme, which is close to a syllable
 * in Indic scripts, Chinese, Japanese kana and Korean Hangul.
 */
export function syllables(word: string): number {
  if (LATIN.test(word)) {
    const core = word
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[^a-z0-9]/g, "");
    if (!core) return 1;
    if (/^\d+$/.test(core)) return core.length;
    let groups = core.match(/[aeiouy]+/g)?.length ?? 0;
    if (groups > 1 && core.endsWith("e") && !core.endsWith("le")) groups -= 1;
    return Math.max(1, groups);
  }
  let count = 0;
  for (const { segment } of graphemeSegmenter.segment(word)) {
    if (/[\p{L}\p{N}]/u.test(segment)) count += 1;
  }
  return Math.max(1, count);
}

const STOPWORDS = new Set(
  (
    "a an the and or but nor of to in on at for with from by as is am are was were be been being " +
    "it its i im ive id ill me my mine you youre your yours he him his she her hers we us our " +
    "they them their this that these those so if then than too very just do does did dont doesnt " +
    "didnt can cant could will wont would should all no not up down out off over into oh ooh ah " +
    "yeah yea hey la na da"
  ).split(" "),
);

/** The word without punctuation or apostrophes, lower-cased. */
function bare(word: string): string {
  return word
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

/**
 * 0..1: how much a word stands out. Higher for long content words, the last
 * word of a line, and words followed by ! or ?; lower for little words.
 */
export function emphasis(word: string, isLast: boolean): number {
  const core = bare(word);
  const stopword = STOPWORDS.has(core);
  let score = 0.5;
  if (stopword) score -= 0.3;
  else if ([...core].length >= 6 || syllables(word) >= 3) score += 0.2;
  if (isLast) score += 0.2;
  if (/[!?！？]/u.test(word)) score += 0.2;
  return Math.min(1, Math.max(0, score));
}

/** Whether a word is followed by a breath: , ; : — … (and the CJK forms). */
export function pausesAfter(word: string): boolean {
  return /[,;:—–…、，；：]$/u.test(word);
}
