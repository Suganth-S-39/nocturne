// Tests for word splitting (all scripts), syllable estimates and emphasis.
import { describe, expect, it } from "vitest";
import { emphasis, pausesAfter, splitWords, syllables } from "./text";

const texts = (line: string) => splitWords(line).map((t) => t.text);

describe("splitWords", () => {
  it("keeps punctuation with its word", () => {
    expect(texts("Hold the moment, let the city sleep")).toEqual([
      "Hold",
      "the",
      "moment,",
      "let",
      "the",
      "city",
      "sleep",
    ]);
    expect(texts("(oh) “stay” — now!")).toEqual(["(oh)", "“stay” —", "now!"]);
    expect(texts("don't stop")).toEqual(["don't", "stop"]);
  });

  it("records where the spaces were", () => {
    expect(splitWords("Neon rivers").map((t) => t.spaceAfter)).toEqual([true, false]);
  });

  it("splits Japanese without spaces into several words", () => {
    const line = "夜の街で君を待っている";
    const tokens = splitWords(line);
    expect(tokens.length).toBeGreaterThan(3);
    expect(tokens.map((t) => t.text).join("")).toBe(line);
    expect(tokens.every((t) => !t.spaceAfter)).toBe(true);
  });

  it("splits Hindi and Tamil on their spaces, keeping vowel signs", () => {
    expect(texts("चाँदनी रात में हम साथ चलें")).toEqual(["चाँदनी", "रात", "में", "हम", "साथ", "चलें"]);
    expect(texts("இரவின் ஒளியில் நாம் நடப்போம்")).toHaveLength(4);
  });

  it("keeps a line of symbols as one token", () => {
    expect(texts("🔥🔥")).toEqual(["🔥🔥"]);
  });
});

describe("syllables", () => {
  it("counts vowel groups in Latin script, minus a silent e", () => {
    expect(syllables("beautiful")).toBe(3);
    expect(syllables("the")).toBe(1);
    expect(syllables("rain,")).toBe(1);
    expect(syllables("name")).toBe(1);
    expect(syllables("city")).toBe(2);
    expect(syllables("little")).toBe(2);
    expect(syllables("Señorita")).toBe(4);
    expect(syllables("1999")).toBe(4);
  });

  it("counts graphemes in other scripts", () => {
    expect(syllables("चाँदनी")).toBe(3);
    expect(syllables("별빛")).toBe(2);
    expect(syllables("夜")).toBe(1);
  });
});

describe("emphasis", () => {
  it("lowers little words and raises long, final or exclaimed ones", () => {
    expect(emphasis("the", false)).toBeLessThan(emphasis("moment", false));
    expect(emphasis("moment", true)).toBeGreaterThan(emphasis("moment", false));
    expect(emphasis("stay!", false)).toBeGreaterThan(emphasis("stay", false));
    for (const word of ["the", "beautiful", "stay!", "夜"]) {
      expect(emphasis(word, true)).toBeLessThanOrEqual(1);
      expect(emphasis(word, false)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("pausesAfter", () => {
  it("marks words followed by a breath", () => {
    expect(pausesAfter("moment,")).toBe(true);
    expect(pausesAfter("on —")).toBe(true);
    expect(pausesAfter("夜、")).toBe(true);
    expect(pausesAfter("moment")).toBe(false);
  });
});
