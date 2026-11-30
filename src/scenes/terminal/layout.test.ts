// Tests for the Terminal layout: lines as code, typing at the singing's pace,
// the cursor, the history above, and that frames don't depend on earlier ones.
import { describe, expect, it } from "vitest";
import { iconFor } from "../../glyph/icons";
import { timeSynced } from "../../lyrics/timing";
import type { LrcLine } from "../../lyrics/types";
import {
  BLINK_MS,
  ICON_COLS,
  codeLine,
  codeLines,
  codeWords,
  rowLength,
  terminalFrame,
  typedTokens,
  wrapTokens,
  type CodeToken,
} from "./layout";

function entry(startMs: number, text: string): LrcLine {
  return { startMs, text, words: null, endMs: null };
}

const lines = timeSynced(
  [
    entry(1_000, "When the stars come out,"),
    entry(5_000, "call me"),
    entry(9_000, "hold on"),
    entry(13_000, "don't let go"),
    entry(17_000, "stay"),
  ],
  25_000,
);
const codes = codeLines(lines);
const options = { showIntro: true, reducedMotion: false };
const text = (i: number) => codes[i]!.tokens.map((t) => t.text).join("");

describe("code lines", () => {
  it("keeps the words and drops the punctuation the code replaces", () => {
    expect(codeWords("When the stars come out,")).toEqual(["When", "the", "stars", "come", "out"]);
    expect(codeWords("don't — let go!")).toEqual(["don't", "let", "go"]);
  });

  it("joins the words with code punctuation, readably", () => {
    for (let i = 0; i < lines.length; i++) {
      const code = text(i);
      const words = codeWords(lines[i].text);
      // Every word appears, in order.
      let at = 0;
      for (const w of words) {
        const found = code.indexOf(w, at);
        expect(found, `${w} in ${code}`).toBeGreaterThanOrEqual(at);
        at = found + w.length;
      }
      expect(code.length).toBe(codes[i]!.length);
    }
    // The same line always gets the same pattern.
    expect(codeLine(lines[1], 1)).toEqual(codes[1]);
  });

  it("types each word's characters while it's sung, in order", () => {
    const code = codes[0]!;
    for (let i = 1; i < code.times.length; i++) {
      expect(code.times[i]).toBeGreaterThanOrEqual(code.times[i - 1]);
    }
    expect(code.times[0]).toBeGreaterThan(lines[0].start);
    expect(code.times[0]).toBeLessThan(lines[0].words[0].end + 1);
  });

  it("gives the first characters as tokens", () => {
    const code = codes[0]!;
    const shown = typedTokens(code, 6)
      .map((t) => t.text)
      .join("");
    expect(shown).toBe(text(0).slice(0, 6));
  });
});

describe("terminalFrame", () => {
  it("shows the title card before the first line", () => {
    const frame = terminalFrame(lines, codes, 0, options);
    expect(frame.intro).toBe(1);
    expect(frame.current).toBeNull();
  });

  it("types the line in as it's sung", () => {
    const line = lines[0];
    const early = terminalFrame(lines, codes, line.start + 100, options);
    const later = terminalFrame(lines, codes, line.end + 200, options);
    expect(early.typed).toBeGreaterThan(0);
    expect(early.typed).toBeLessThan(later.typed);
    expect(later.typed).toBe(codes[0]!.length);
  });

  it("keeps earlier lines above, newest first", () => {
    const frame = terminalFrame(lines, codes, lines[3].start + 1_000, options);
    expect(frame.history.map((h) => h.code.line)).toEqual([2, 1, 0]);
    expect(frame.history.map((h) => h.depth)).toEqual([1, 2, 3]);
    // Just as a line starts, the history is still a row lower.
    const moving = terminalFrame(lines, codes, lines[3].start + 10, options);
    expect(moving.history[0].depth).toBeLessThan(0.5);
  });

  it("holds the cursor solid while typing and blinks after", () => {
    const line = lines[1];
    expect(terminalFrame(lines, codes, line.start + 150, options).cursorOn).toBe(true);
    const done = codes[1]!.times.at(-1)!;
    expect(terminalFrame(lines, codes, done + BLINK_MS * 0.5, options).cursorOn).toBe(true);
    expect(terminalFrame(lines, codes, done + BLINK_MS * 1.5, options).cursorOn).toBe(false);
    expect(terminalFrame(lines, codes, done + BLINK_MS * 2.5, options).cursorOn).toBe(true);
  });

  it("never depends on earlier frames", () => {
    const times = [lines[2].start + 300, 500, lines[4].start + 50, lines[1].start + 20];
    const direct = times.map((t) => terminalFrame(lines, codes, t, options));
    for (const t of [...times].reverse()) terminalFrame(lines, codes, t + 17, options);
    expect(times.map((t) => terminalFrame(lines, codes, t, options))).toEqual(direct);
  });
});

describe("wrapTokens", () => {
  const tokens = [
    { text: "now", kind: "word" as const },
    { text: ".", kind: "punct" as const },
    { text: "I", kind: "word" as const },
    { text: ".", kind: "punct" as const },
    { text: "should", kind: "word" as const },
    { text: ".", kind: "punct" as const },
    { text: "be", kind: "word" as const },
  ];

  it("leaves short lines alone", () => {
    expect(wrapTokens(tokens, 40)).toEqual([tokens]);
  });

  it("wraps between tokens, keeping words whole and every character", () => {
    const rows = wrapTokens(tokens, 8);
    expect(rows.map((row) => row.map((t) => t.text).join(""))).toEqual(["now.I.", "should.", "be"]);
    for (const row of rows) expect(rowLength(row)).toBeLessThanOrEqual(8);
  });

  it("cuts only words longer than a whole row", () => {
    const rows = wrapTokens([{ text: "supercalifragilistic", kind: "word" }], 8);
    expect(rows.map((row) => row.map((t) => t.text).join(""))).toEqual([
      "supercal",
      "ifragili",
      "stic",
    ]);
  });
});

describe("Terminal Glyph", () => {
  const glyphCodes = codeLines(lines, { glyph: true });
  const joined = (i: number) => glyphCodes[i]!.tokens.map((t) => t.text).join("");

  it("makes every third lyric line a plain comment", () => {
    expect(glyphCodes.map((c) => c?.comment)).toEqual([false, false, true, false, false]);
    expect(joined(2)).toBe("// hold on");
    // Plain Terminal never has comment lines.
    expect(codes.some((c) => c?.comment)).toBe(false);
  });

  it("puts each word's icon on the word, and only on words", () => {
    const tokens = glyphCodes[0]!.tokens;
    const stars = tokens.find((t) => t.text === "stars");
    expect(iconFor("stars")).not.toBeNull();
    expect(stars?.icon).toBe(iconFor("stars"));
    expect(tokens.find((t) => t.text === "the")?.icon).toBeUndefined();
    expect(tokens.filter((t) => t.kind !== "word").every((t) => !t.icon)).toBe(true);
    // Icons aren't typed characters: the text and its timing are unchanged.
    expect(joined(0)).toBe(text(0));
    expect(glyphCodes[0]!.times).toEqual(codes[0]!.times);
  });

  it("types a comment's // with its first word", () => {
    const comment = glyphCodes[2]!;
    const firstWord = lines[2].words[0];
    expect(comment.times[0]).toBeGreaterThanOrEqual(firstWord.start);
    expect(comment.times[3]).toBeLessThanOrEqual(firstWord.end + 1);
  });

  it("keeps an icon on the row of its word when wrapping", () => {
    const tokens: CodeToken[] = [
      { text: "hold", kind: "word" },
      { text: ".", kind: "punct" },
      { text: "the", kind: "word" },
      { text: ".", kind: "punct" },
      { text: "fire", kind: "word", icon: "fire" },
    ];
    // "hold.the." is 9 columns; the icon and "fire" need 6 more.
    const rows = wrapTokens(tokens, 12);
    expect(rows.map((row) => row.map((t) => t.text).join(""))).toEqual(["hold.the.", "fire"]);
    expect(rows[1][0].icon).toBe("fire");
    expect(rowLength(rows[1])).toBe(4 + ICON_COLS);
    for (const row of rows) expect(rowLength(row)).toBeLessThanOrEqual(12);
  });

  it("keeps the icon only on the first piece of a cut word", () => {
    const rows = wrapTokens([{ text: "fireworks", kind: "word", icon: "fire" }], 6);
    expect(rows.map((row) => row.map((t) => t.text).join(""))).toEqual(["fire", "works"]);
    expect(rows[0][0].icon).toBe("fire");
    expect(rows[1][0].icon).toBeUndefined();
  });

  it("gives typed tokens their icons", () => {
    const shown = typedTokens(glyphCodes[0]!, glyphCodes[0]!.length);
    expect(shown.find((t) => t.text === "stars")?.icon).toBe(iconFor("stars"));
  });
});
