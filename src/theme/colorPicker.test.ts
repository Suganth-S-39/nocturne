// Tests for the colour picker's maths.
import { describe, expect, it } from "vitest";
import { hexToHsva, hsvaToHex, parseHexInput } from "./colorPicker";

describe("colour picker maths", () => {
  it("converts primaries both ways", () => {
    expect(hexToHsva("#FF0000")).toEqual({ h: 0, s: 1, v: 1, a: 1 });
    expect(hexToHsva("#00FF00").h).toBe(120);
    expect(hexToHsva("#0000FF").h).toBe(240);
    expect(hsvaToHex({ h: 0, s: 1, v: 1, a: 1 })).toBe("#FF0000");
    expect(hsvaToHex({ h: 240, s: 1, v: 1, a: 1 })).toBe("#0000FF");
  });

  it("round-trips arbitrary colours", () => {
    for (const hex of ["#0C2139", "#D9824A", "#F2F2F4", "#7F7F7F", "#000000", "#FFFFFFB8"]) {
      expect(hsvaToHex(hexToHsva(hex))).toBe(hex);
    }
  });

  it("writes alpha only when translucent", () => {
    expect(hsvaToHex({ h: 0, s: 0, v: 1, a: 1 })).toBe("#FFFFFF");
    expect(hsvaToHex({ h: 0, s: 0, v: 1, a: 0.5 })).toBe("#FFFFFF80");
  });

  it("reads typed hex codes", () => {
    expect(parseHexInput("abc")).toBe("#AABBCC");
    expect(parseHexInput(" #12ab34 ")).toBe("#12AB34");
    expect(parseHexInput("#12ab34cc")).toBe("#12AB34CC");
    expect(parseHexInput("#12ab3")).toBeNull();
    expect(parseHexInput("blue")).toBeNull();
  });
});
