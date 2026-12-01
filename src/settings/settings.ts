// Your saved choices (PROMPT.md §11, Phase 4) and their defaults. `sanitize`
// turns whatever is in the settings file into valid settings: unknown keys
// are dropped, missing or broken values fall back to the defaults, numbers
// are clamped. So an old, hand-edited or damaged file never breaks the app.
// Pure, so it's unit-tested.

import { STYLE_IDS, type StyleId } from "../scenes/ids";
import { DEFAULT_HOTKEYS, sanitizeHotkeys, type Hotkeys } from "../shell/hotkeys";
import { FONT_IDS, type FontId } from "../theme/fonts";
import { DEFAULT_TEXT_TOKENS, type TextTokens } from "../theme/palettes";

export type ScreenMode = "window" | "fullscreen" | "overlay";
export type BackgroundMode = "gradient" | "albumBlur" | "custom" | "transparent";

/** Colour overrides (#RRGGBB or #RRGGBBAA); null = the style's default. */
export interface ColorOverrides {
  text: string | null;
  highlight: string | null;
  secondary: string | null;
}

export interface Settings {
  style: StyleId;
  /** The Size panel: 0.5–2. */
  sizeScale: number;
  font: FontId;
  colors: ColorOverrides;
  /** Newest first, for the colour picker. */
  recentColors: string[];
  /** Colours from the album cover. */
  albumColors: boolean;
  mode: ScreenMode;
  alwaysOnTop: boolean;
  background: BackgroundMode;
  /** "Your own" background: a file name in the backgrounds folder; null = none chosen. */
  customBackground: string | null;
  /** How much "Your own" background is darkened for the lyrics, 0–0.85. */
  customDim: number;
  /** Fade the controls out after 2.5 s without mouse movement. */
  autoHide: boolean;
  /** Keep the display on while music plays. */
  keepAwake: boolean;
  /** Animate at the display's full refresh rate instead of ~60–72 fps. */
  matchDisplay: boolean;
  /** Line lyrics up with the singing by listening to the audio. */
  autoSync: boolean;
  /** Icons beside words (Glyph styles): white glyphs or colour emoji. */
  iconStyle: "glyph" | "emoji";
  /** Window mode: no moving or resizing. Floating: clicks pass through. */
  locked: boolean;
  /** The close button hides Nocturne to the tray (it keeps running). */
  closeToTray: boolean;
  /** The monitor full screen goes to (its system name); null = the current one. */
  fullscreenMonitor: string | null;
  /** Global hotkeys, per action; null = off. */
  hotkeys: Hotkeys;
  /** The "still running in the tray" note has been shown once. */
  toldAboutTray: boolean;
}

export const SIZE_MIN = 0.5;
export const SIZE_MAX = 2;
export const MAX_RECENT_COLORS = 8;
export const CUSTOM_DIM_MAX = 0.85;

export const DEFAULT_SETTINGS: Settings = {
  style: "driftWall",
  sizeScale: 1,
  font: "segoe",
  colors: { text: null, highlight: null, secondary: null },
  recentColors: [],
  albumColors: false,
  mode: "window",
  alwaysOnTop: false,
  background: "gradient",
  customBackground: null,
  customDim: 0.4,
  autoHide: true,
  keepAwake: false,
  matchDisplay: false,
  autoSync: true,
  iconStyle: "glyph",
  locked: false,
  closeToTray: true,
  fullscreenMonitor: null,
  hotkeys: DEFAULT_HOTKEYS,
  toldAboutTray: false,
};

const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function color(value: unknown): string | null {
  return isHexColor(value) ? value.toUpperCase() : null;
}

/** Valid settings from anything (a parsed file, a patch, garbage). */
export function sanitize(raw: unknown): Settings {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const colors = (input.colors && typeof input.colors === "object" ? input.colors : {}) as Record<
    string,
    unknown
  >;
  const size = typeof input.sizeScale === "number" ? input.sizeScale : NaN;
  const dim = typeof input.customDim === "number" ? input.customDim : NaN;
  return {
    style: pick(input.style, STYLE_IDS, d.style),
    sizeScale: Number.isFinite(size) ? Math.min(SIZE_MAX, Math.max(SIZE_MIN, size)) : d.sizeScale,
    font: pick(input.font, FONT_IDS, d.font),
    colors: {
      text: color(colors.text),
      highlight: color(colors.highlight),
      secondary: color(colors.secondary),
    },
    recentColors: Array.isArray(input.recentColors)
      ? [...new Set(input.recentColors.filter(isHexColor).map((c) => c.toUpperCase()))].slice(
          0,
          MAX_RECENT_COLORS,
        )
      : [],
    albumColors: bool(input.albumColors, d.albumColors),
    mode: pick(input.mode, ["window", "fullscreen", "overlay"] as const, d.mode),
    alwaysOnTop: bool(input.alwaysOnTop, d.alwaysOnTop),
    background: pick(
      input.background,
      ["gradient", "albumBlur", "custom", "transparent"] as const,
      d.background,
    ),
    customBackground:
      typeof input.customBackground === "string" &&
      input.customBackground.length > 0 &&
      input.customBackground.length <= 255 &&
      !/[\\/:]/.test(input.customBackground)
        ? input.customBackground
        : null,
    customDim: Number.isFinite(dim) ? Math.min(CUSTOM_DIM_MAX, Math.max(0, dim)) : d.customDim,
    autoHide: bool(input.autoHide, d.autoHide),
    keepAwake: bool(input.keepAwake, d.keepAwake),
    matchDisplay: bool(input.matchDisplay, d.matchDisplay),
    autoSync: bool(input.autoSync, d.autoSync),
    iconStyle: pick(input.iconStyle, ["glyph", "emoji"] as const, d.iconStyle),
    locked: bool(input.locked, d.locked),
    closeToTray: bool(input.closeToTray, d.closeToTray),
    fullscreenMonitor:
      typeof input.fullscreenMonitor === "string" && input.fullscreenMonitor.length <= 128
        ? input.fullscreenMonitor
        : null,
    hotkeys: sanitizeHotkeys(input.hotkeys),
    toldAboutTray: bool(input.toldAboutTray, d.toldAboutTray),
  };
}

/** The lyric colours: your overrides on top of the defaults. */
export function textTokens(colors: ColorOverrides): TextTokens {
  return {
    primary: colors.text ?? DEFAULT_TEXT_TOKENS.primary,
    secondary: colors.secondary ?? DEFAULT_TEXT_TOKENS.secondary,
    past: DEFAULT_TEXT_TOKENS.past,
    highlightBg: colors.highlight ?? DEFAULT_TEXT_TOKENS.highlightBg,
  };
}

/** Puts `color` at the front of the recent list (no duplicates, capped). */
export function withRecentColor(recent: string[], color: string): string[] {
  const upper = color.toUpperCase();
  return [upper, ...recent.filter((c) => c !== upper)].slice(0, MAX_RECENT_COLORS);
}
