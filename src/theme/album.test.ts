import { describe, expect, it } from "vitest";
import type { AlbumArt } from "../media/types";
import { ALBUM_LAYOUT, albumTheme, samePalette } from "./album";
import { DEFAULT_TEXT_TOKENS, PALETTES } from "./palettes";

const art = (colors: AlbumArt["colors"]): AlbumArt => ({
  trackKey: "t1",
  colors,
  artDataUrl: null,
  artDim: 1,
});

const COLORS = {
  deep: "#2D110F",
  base: "#454545",
  mid: "#84625E",
  glow: "#EE6F61",
  text: "#F2F0EE",
};

describe("albumTheme", () => {
  it("uses Dusk and the default lyric colours without a cover", () => {
    expect(albumTheme(null)).toEqual({ palette: PALETTES.dusk, text: DEFAULT_TEXT_TOKENS });
    expect(albumTheme(art(null)).palette).toBe(PALETTES.dusk);
  });

  it("turns the cover's colours into a palette and lyric colours", () => {
    const theme = albumTheme(art(COLORS));
    expect(theme.palette).toMatchObject({ id: "album", deep: "#2D110F", glow: "#EE6F61" });
    expect(theme.palette.layout).toBe(ALBUM_LAYOUT);
    expect(theme.text.primary).toBe("#F2F0EE");
    expect(theme.text.secondary).toBe("rgba(242, 240, 238, 0.45)");
    expect(theme.text.past).toBe("rgba(242, 240, 238, 0.28)");
    expect(theme.text.highlightBg).toBe(DEFAULT_TEXT_TOKENS.highlightBg);
  });

  it("gives the same object for the same cover", () => {
    const cover = art(COLORS);
    expect(albumTheme(cover)).toBe(albumTheme(cover));
  });
});

describe("samePalette", () => {
  it("compares colours and layout, not identity", () => {
    const a = albumTheme(art(COLORS)).palette;
    const b = albumTheme(art({ ...COLORS })).palette;
    expect(a).not.toBe(b);
    expect(samePalette(a, b)).toBe(true);
    expect(samePalette(a, albumTheme(art({ ...COLORS, glow: "#FFFFFF" })).palette)).toBe(false);
    expect(samePalette(PALETTES.lens, PALETTES.web)).toBe(false);
  });
});
