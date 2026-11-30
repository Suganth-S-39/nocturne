// Tests for the word → icon lookup and the generated icon data.
import { describe, expect, it } from "vitest";
import { allIcons, baseForms, iconEmoji, iconFor, iconPaths, normalizeWord } from "./icons";

describe("iconFor", () => {
  it("finds words as written and with punctuation", () => {
    expect(iconFor("Rain")).toBe("cloud-rain");
    expect(iconFor("moon,")).toBe("moon");
    expect(iconFor("“fire!”")).toBe("fire");
  });

  it("finds simple word forms", () => {
    expect(iconFor("stars")).toBe("star");
    expect(iconFor("cries")).toBe("drop");
    expect(iconFor("cried")).toBe("drop");
    expect(iconFor("dancing")).toBe("disco-ball");
    expect(iconFor("dancin'")).toBe("disco-ball");
    expect(iconFor("running")).toBe("person-simple-run");
    expect(iconFor("burned")).toBe("fire");
    expect(iconFor("kisses")).toBe("heart");
  });

  it("uses the synonym table", () => {
    expect(iconFor("moonlight")).toBe("moon");
    expect(iconFor("sunshine")).toBe("sun");
    expect(iconFor("heartbroken")).toBe("heart-break");
  });

  it("never gives everyday words an icon", () => {
    for (const word of ["the", "my", "oh", "yeah", "baby", "I'm", "don't", "you're"]) {
      expect(iconFor(word)).toBeNull();
    }
    expect(iconFor("")).toBeNull();
    expect(iconFor("…")).toBeNull();
  });

  it("leaves unknown words alone", () => {
    expect(iconFor("serendipity")).toBeNull();
  });
});

describe("helpers", () => {
  it("normalises words", () => {
    expect(normalizeWord("Don’t")).toBe("don't");
    expect(normalizeWord("(walkin')")).toBe("walkin'");
  });

  it("lists base forms with the word itself first", () => {
    expect(baseForms("skies")[0]).toBe("skies");
    expect(baseForms("skies")).toContain("sky");
  });
});

describe("icon data", () => {
  it("has a shape and an emoji for every icon the map uses", () => {
    const icons = allIcons();
    expect(icons.length).toBeGreaterThan(100);
    for (const id of icons) {
      expect(iconPaths(id).length, id).toBeGreaterThan(0);
      expect(iconEmoji(id), id).not.toBe("");
    }
  });
});
