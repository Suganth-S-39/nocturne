// The contract every lyric style implements (PROMPT.md §8.1).
//
// A scene owns its DOM (or canvas) under the root it's given and is driven
// by the director: `setLyrics` when the content changes, `update` every
// frame. Golden rule: what `update(t)` draws depends only on `t` and the
// lyrics, never on earlier frames, so seeking, pausing and starting
// mid-song all look right instantly. (Decorative motion such as a slow sway
// may use its own clock.)
//
// Additions to the spec's sketch: `setPaused` (the "paused" state freezes
// decorative motion; the director dims), `setOptions` (the size slider,
// font and reduced motion can change while mounted) and
// `TrackMeta.message` (what to show when there are no lyrics).

import type { LyricsDoc } from "../lyrics/types";
import type { StyleId } from "../scenes/ids";
import type { Palette, TextTokens } from "../theme/palettes";

export interface ThemeTokens {
  palette: Palette;
  text: TextTokens;
  /** Text colour on the tape label. */
  labelInk: string;
}

export interface TrackMeta {
  title: string;
  artist: string;
  /** Shown instead of lyrics (no lyrics, instrumental, ad…). */
  message?: { title: string; hint?: string };
  /** Demo lyrics while nothing plays: no title card. */
  demo?: boolean;
}

/** Icons beside words: Phosphor's white glyphs, or colour emoji. */
export type IconStyle = "glyph" | "emoji";

export interface SceneOptions {
  /** Lyric font stack, script fallbacks included (a plain CSS value, no var()). */
  fontFamily: string;
  /** The Size slider: 0.5–2 (PROMPT.md §9.2). */
  sizeScale: number;
  /** Windows "animation effects off": fades only, no 3D. */
  reducedMotion: boolean;
  iconStyle: IconStyle;
}

export interface SceneContext extends SceneOptions {
  theme: ThemeTokens;
}

export interface Scene {
  readonly id: StyleId;
  mount(root: HTMLElement, ctx: SceneContext): void;
  /**
   * New content. `doc` with `meta`: lyrics (the title card uses `meta`).
   * `doc` null with `meta`: no lyrics, show `meta.message`. Both null: blank.
   */
  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void;
  /**
   * Draws lyrics time `tMs` (song position + offset, plus the director's
   * small lead so words land on the voice). Called every frame.
   */
  update(tMs: number, dtMs: number): void;
  setTheme(tokens: ThemeTokens): void;
  setOptions(options: SceneOptions): void;
  setPaused(paused: boolean): void;
  /** Stage size in CSS pixels. */
  resize(width: number, height: number, dpr: number): void;
  unmount(): void;
}
