// Album colours (PROMPT.md §11.4, Phase 7): the palette and lyric colour that
// Rust picked from the cover of the song that's playing
// (src-tauri/src/art/palette.rs, contrast already checked there), as the
// theme the stage uses while "Album colors" is on. Without a cover: Dusk,
// the documented fallback (D-034), with the default lyric colours.

import type { AlbumArt } from "../media/types";
import { DEFAULT_TEXT_TOKENS, PALETTES, type Palette, type TextTokens } from "./palettes";

/** Where the album tones sit: deep low left, mid right of centre, glow at the right edge, like most styles. */
export const ALBUM_LAYOUT: Palette["layout"] = {
  deep: [0.03, 0.77],
  mid: [0.8, 0.46],
  glow: [0.96, 0.4],
};

export interface AlbumTheme {
  palette: Palette;
  text: TextTokens;
}

const DUSK_THEME: AlbumTheme = { palette: PALETTES.dusk, text: DEFAULT_TEXT_TOKENS };
const themes = new WeakMap<AlbumArt, AlbumTheme>();

/** The theme for a cover: the same object each time for the same cover. */
export function albumTheme(art: AlbumArt | null): AlbumTheme {
  const colors = art?.colors;
  if (!art || !colors) return DUSK_THEME;
  let theme = themes.get(art);
  if (!theme) {
    theme = {
      palette: {
        id: "album",
        deep: colors.deep,
        base: colors.base,
        mid: colors.mid,
        glow: colors.glow,
        layout: ALBUM_LAYOUT,
      },
      text: {
        primary: colors.text,
        secondary: withAlpha(colors.text, 0.45),
        past: withAlpha(colors.text, 0.28),
        highlightBg: DEFAULT_TEXT_TOKENS.highlightBg,
      },
    };
    themes.set(art, theme);
  }
  return theme;
}

/** Same palette colours and layout (ids aside)? */
export function samePalette(a: Palette, b: Palette): boolean {
  return (
    a.deep === b.deep &&
    a.base === b.base &&
    a.mid === b.mid &&
    a.glow === b.glow &&
    a.layout.deep.join() === b.layout.deep.join() &&
    a.layout.mid.join() === b.layout.mid.join() &&
    a.layout.glow.join() === b.layout.glow.join()
  );
}

/** "#RRGGBB" at `alpha` as rgba(), like the default text tokens. */
function withAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${value >> 16}, ${(value >> 8) & 0xff}, ${value & 0xff}, ${alpha})`;
}
