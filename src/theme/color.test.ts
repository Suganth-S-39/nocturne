// Tests for the renderer's colour maths.
import { describe, expect, it } from "vitest";
import {
  hexToLinear,
  hexToRgb,
  linearToHex,
  linearToSrgb,
  luminance,
  mixShaderPalettes,
  shaderPalette,
  srgbToLinear,
} from "./color";
import { PALETTES } from "./palettes";

describe("colour conversions", () => {
  it("reads hex colours", () => {
    expect(hexToRgb("#FF8000")).toEqual([1, 128 / 255, 0]);
  });

  it("round-trips through linear light", () => {
    for (const hex of ["#000000", "#FFFFFF", "#0C2139", "#D9824A", "#7F7F7F"]) {
      expect(linearToHex(hexToLinear(hex))).toBe(hex);
    }
    for (let c = 0; c <= 1; c += 0.05) {
      expect(linearToSrgb(srgbToLinear(c))).toBeCloseTo(c, 6);
    }
  });

  it("puts mid-grey well below half in linear light", () => {
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214, 3);
  });
});

describe("luminance", () => {
  it("reads hex and rgb() colours", () => {
    expect(luminance("#FFFFFF")).toBeCloseTo(1, 6);
    expect(luminance("#000")).toBe(0);
    expect(luminance("#FFFFFF80")).toBeCloseTo(1, 6);
    expect(luminance("rgba(255, 255, 255, 0.72)")).toBeCloseTo(1, 6);
    expect(luminance("rgb(0 0 0)")).toBe(0);
    expect(luminance("tomato")).toBeNull();
  });
});

describe("palette blending", () => {
  const a = shaderPalette(PALETTES.driftWall);
  const b = shaderPalette(PALETTES.lens);

  it("starts and ends on the two palettes", () => {
    expect(mixShaderPalettes(a, b, 0)).toEqual(a);
    expect(mixShaderPalettes(a, b, 1)).toEqual(b);
  });

  it("moves the blobs and mixes the colours in between", () => {
    const half = mixShaderPalettes(a, b, 0.5);
    expect(half.glowAt[1]).toBeCloseTo((a.glowAt[1] + b.glowAt[1]) / 2, 9);
    expect(half.base[0]).toBeCloseTo((a.base[0] + b.base[0]) / 2, 9);
  });
});
