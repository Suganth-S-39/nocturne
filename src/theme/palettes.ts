// Style palettes and lyric text tokens (PROMPT.md §9.1).
//
// Background roles: `deep` (darkest corner), `base` (body colour), `mid`
// (lighter body tone) and `glow` (accent bloom). Values were sampled in
// Phase 0 from the reference gallery cards by scripts/sample_palettes.py
// (9x9 patch averages cancel the film grain). `layout` records where each
// tone sits on the canvas (0..1, origin top-left), so the WebGL gradient can
// place its blobs the same way. DESIGN_NOTES.md compares these values with the
// first-draft ones and explains the differences.

import type { StyleId } from "../scenes/ids";

export type PaletteId = StyleId | "dusk";

/** A point on the canvas in normalised coordinates (0..1, origin top-left). */
export type Vec2 = readonly [x: number, y: number];

export interface Palette {
  /** A style's own palette, Dusk, or one picked from an album cover. */
  readonly id: PaletteId | "album";
  readonly deep: string;
  readonly base: string;
  readonly mid: string;
  readonly glow: string;
  readonly layout: {
    readonly deep: Vec2;
    readonly mid: Vec2;
    readonly glow: Vec2;
  };
}

// Where a glow says "draft value kept", the bloom's centre sits beyond the
// card edge and its hue contrasts with the body, so the visible sample is a
// dull blend. The blob's core colour has to be more vivid than that; Phase 3
// tunes these against the reference with the real shader.
export const PALETTES: Readonly<Record<PaletteId, Palette>> = {
  driftWall: {
    id: "driftWall",
    deep: "#0C2139",
    base: "#284E6F",
    mid: "#526D80",
    glow: "#D9824A", // draft value kept (sampled edge blend: #B37551)
    layout: { deep: [0.02, 0.69], mid: [0.77, 0.42], glow: [0.97, 0.61] },
  },
  lens: {
    id: "lens",
    deep: "#2D0C3D",
    base: "#852862",
    mid: "#C34D67",
    glow: "#E7795D",
    layout: { deep: [0.03, 0.71], mid: [0.8, 0.44], glow: [0.96, 0.52] },
  },
  glyph: {
    id: "glyph",
    deep: "#08332E",
    base: "#2D7963",
    mid: "#67A475",
    glow: "#C3B968",
    layout: { deep: [0.03, 0.75], mid: [0.78, 0.45], glow: [0.97, 0.53] },
  },
  lensGlyph: {
    id: "lensGlyph",
    deep: "#34122F",
    base: "#9B3F47",
    mid: "#D5775F",
    glow: "#EEA273",
    layout: { deep: [0.03, 0.75], mid: [0.81, 0.48], glow: [0.96, 0.46] },
  },
  terminal: {
    id: "terminal",
    deep: "#0D141D",
    base: "#282D45",
    mid: "#403C56",
    glow: "#C8402E", // draft value kept (sampled edge blend: #943532)
    layout: { deep: [0.03, 0.76], mid: [0.62, 0.48], glow: [0.97, 0.52] },
  },
  terminalGlyph: {
    id: "terminalGlyph",
    deep: "#121223",
    base: "#412860",
    mid: "#773770",
    glow: "#C0406A", // draft value kept (sampled edge blend: #A7406D)
    layout: { deep: [0.03, 0.77], mid: [0.79, 0.43], glow: [0.96, 0.4] },
  },
  branches: {
    id: "branches",
    deep: "#031A13",
    base: "#15553C",
    mid: "#3F8C5E",
    glow: "#67BB7B",
    layout: { deep: [0.03, 0.79], mid: [0.78, 0.54], glow: [0.96, 0.39] },
  },
  web: {
    id: "web",
    deep: "#1D0E06",
    base: "#73391B",
    mid: "#B76B37",
    glow: "#E0914E",
    layout: { deep: [0.03, 0.77], mid: [0.8, 0.46], glow: [0.96, 0.36] },
  },
  constellation: {
    id: "constellation",
    deep: "#06071F",
    base: "#23225B",
    mid: "#4E4687",
    glow: "#9A86D8", // draft value kept (sampled edge blend: #796AB0)
    layout: { deep: [0.03, 0.76], mid: [0.8, 0.46], glow: [0.96, 0.36] },
  },
  thread: {
    id: "thread",
    deep: "#0A1D36",
    base: "#1D4C88",
    mid: "#5A93D4",
    glow: "#83BBF5",
    layout: { deep: [0.02, 0.77], mid: [0.88, 0.46], glow: [0.97, 0.37] },
  },
  // Default and album-match fallback, sampled from the stage-view shots.
  dusk: {
    id: "dusk",
    deep: "#11172D",
    base: "#281F37",
    mid: "#38233E",
    glow: "#4A2846",
    layout: { deep: [0.08, 0.09], mid: [0.77, 0.59], glow: [0.94, 0.89] },
  },
};

export const DEFAULT_PALETTE_ID: PaletteId = "dusk";

/** Lyric text colours. Users can override these in the Aesthetics panel. */
export interface TextTokens {
  readonly primary: string;
  readonly secondary: string;
  readonly past: string;
  /** Fill of the "tape label" behind the active word. */
  readonly highlightBg: string;
}

export const DEFAULT_TEXT_TOKENS: TextTokens = {
  primary: "#F2F2F4",
  secondary: "rgba(242, 242, 244, 0.45)",
  past: "rgba(242, 242, 244, 0.28)",
  // Sampled: the reference label is white at 70-74 % opacity on three
  // different palettes (not an opaque grey), so it takes on the scene's tint.
  highlightBg: "rgba(255, 255, 255, 0.72)",
};

/**
 * Text colour on the tape label: a near-black tinted by the palette. The
 * sampled label text matches the palette body at about 30 % brightness.
 */
export function labelInk(palette: Palette): string {
  return shadeHex(palette.base, 0.3);
}

/** Terminal styles (always Cascadia Code). */
export const TERMINAL_TOKENS = {
  fg: "#8CA6FF", // sampled (draft #AEB6FF)
  punct: "#8A93C9", // draft: punctuation is too thin to sample
  comment: "#6B7393", // draft: not visible in the references
  cursor: "#FF2921", // sampled (draft #FF2D2D)
} as const;

/** Terminal Glyph's icons (when not colour emoji): code-highlight colours. */
export const TERMINAL_ICON_COLOURS = ["#FF8FB8", "#FFC978", "#79E2C0", "#86CCFF"] as const;

/** Thread style (chat bubbles). */
export const THREAD_TOKENS = {
  bubbleOut: "#0088FF", // sampled
  bubbleIn: "#262629", // sampled (draft #2B2B2F)
  bubbleText: "#FFFFFF",
} as const;

/** Multiplies an sRGB hex colour (#RRGGBB) by `factor` in 0..1 (towards black). */
export function shadeHex(hex: string, factor: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const channels = [value >> 16, (value >> 8) & 0xff, value & 0xff];
  return `#${channels
    .map((c) =>
      Math.round(c * factor)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/**
 * Static CSS approximation of the palette's mesh gradient: base fill plus soft
 * deep / mid / glow blobs at their layout points. Used as a placeholder until
 * the WebGL background lands (Phase 3) and later as a cheap fallback.
 */
export function previewGradientCss(palette: Palette): string {
  const at = ([x, y]: Vec2) => `${Math.round(x * 100)}% ${Math.round(y * 100)}%`;
  // `${hex}00` = same colour at zero alpha, which avoids grey fringes.
  const blob = (color: string, point: Vec2, size: string, reach: number) =>
    `radial-gradient(ellipse ${size} at ${at(point)}, ${color} 0%, ${color}00 ${reach}%)`;
  return [
    blob(palette.glow, palette.layout.glow, "55% 70%", 70),
    blob(palette.mid, palette.layout.mid, "60% 75%", 75),
    blob(palette.deep, palette.layout.deep, "85% 100%", 80),
    palette.base,
  ].join(", ");
}
