// Colour maths for the renderer: sRGB hex to linear light and back, and the
// palette blend used while the background moves from one style's colours to
// another's (~800 ms, PROMPT.md §8.1). Pure functions.
//
// Blending happens in linear light, the way light mixes, which keeps
// transitions between contrasting palettes from going muddy.

import type { Palette, Vec2 } from "./palettes";

export type Rgb = readonly [r: number, g: number, b: number];

/** "#RRGGBB" to sRGB channels in 0..1. */
export function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(c: number): number {
  const x = Math.min(1, Math.max(0, c));
  return x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
}

export function hexToLinear(hex: string): Rgb {
  const [r, g, b] = hexToRgb(hex);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}

export function linearToHex(rgb: Rgb): string {
  return `#${rgb
    .map((c) =>
      Math.round(linearToSrgb(c) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/** Exactly `a` at t = 0 and exactly `b` at t = 1. */
function mix(a: number, b: number, t: number): number {
  return a * (1 - t) + b * t;
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

function mixVec(a: Vec2, b: Vec2, t: number): Vec2 {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t)];
}

/**
 * Relative luminance (0 black … 1 white) of a CSS colour written as
 * #RGB, #RRGGBB, #RRGGBBAA or rgb()/rgba(); null for anything else. Alpha is
 * ignored: it answers "is this a light or a dark colour".
 */
export function luminance(css: string): number | null {
  let rgb: Rgb | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(css.trim());
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((d) => d + d).join("") : hex[1];
    rgb = hexToRgb(`#${digits.slice(0, 6)}`);
  } else {
    const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(css.trim());
    if (fn) rgb = [Number(fn[1]) / 255, Number(fn[2]) / 255, Number(fn[3]) / 255];
  }
  if (!rgb) return null;
  const [r, g, b] = rgb.map(srgbToLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A palette as the shader uses it: linear colours plus blob positions. */
export interface ShaderPalette {
  base: Rgb;
  deep: Rgb;
  mid: Rgb;
  glow: Rgb;
  deepAt: Vec2;
  midAt: Vec2;
  glowAt: Vec2;
}

export function shaderPalette(palette: Palette): ShaderPalette {
  return {
    base: hexToLinear(palette.base),
    deep: hexToLinear(palette.deep),
    mid: hexToLinear(palette.mid),
    glow: hexToLinear(palette.glow),
    deepAt: palette.layout.deep,
    midAt: palette.layout.mid,
    glowAt: palette.layout.glow,
  };
}

/** `t` = 0 gives `a`, 1 gives `b`; colours mix in linear light. */
export function mixShaderPalettes(a: ShaderPalette, b: ShaderPalette, t: number): ShaderPalette {
  return {
    base: mixRgb(a.base, b.base, t),
    deep: mixRgb(a.deep, b.deep, t),
    mid: mixRgb(a.mid, b.mid, t),
    glow: mixRgb(a.glow, b.glow, t),
    deepAt: mixVec(a.deepAt, b.deepAt, t),
    midAt: mixVec(a.midAt, b.midAt, t),
    glowAt: mixVec(a.glowAt, b.glowAt, t),
  };
}
