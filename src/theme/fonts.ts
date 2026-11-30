// The lyric fonts for the Font panel (PROMPT.md §11.3). Nunito, Mulish, Jost
// and Bodoni Moda are bundled (src/styles/fonts.css, SIL Open Font License);
// Segoe UI Variable, Georgia and Arial come with Windows. Every stack ends
// with the script fallbacks so Indic and CJK lyrics still render.

export const FONT_IDS = [
  "segoe",
  "nunito",
  "georgia",
  "arial",
  "mulish",
  "jost",
  "bodoni",
] as const;
export type FontId = (typeof FONT_IDS)[number];

export interface FontInfo {
  /** Shown in the Font panel, in the font itself. */
  name: string;
  /** CSS families, first choice first. */
  family: string;
  /** Bundled web font that must load before text is measured. */
  bundled: boolean;
}

export const FONTS: Readonly<Record<FontId, FontInfo>> = {
  segoe: {
    name: "Segoe UI Variable",
    family: '"Segoe UI Variable Display", "Segoe UI"',
    bundled: false,
  },
  nunito: { name: "Nunito", family: '"Nunito"', bundled: true },
  georgia: { name: "Georgia", family: "Georgia, serif", bundled: false },
  arial: { name: "Arial", family: "Arial", bundled: false },
  mulish: { name: "Mulish", family: '"Mulish"', bundled: true },
  jost: { name: "Jost", family: '"Jost"', bundled: true },
  bodoni: { name: "Bodoni Moda", family: '"Bodoni Moda", serif', bundled: true },
};

/** The full stack for lyrics in `font`, script fallbacks included. */
export function lyricFontStack(font: FontId, scriptFallback: string): string {
  return [FONTS[font].family, "system-ui", "sans-serif", scriptFallback].filter(Boolean).join(", ");
}

/** Waits for a bundled font so text measured right after uses it (≤ 1.5 s). */
export async function ensureFontLoaded(font: FontId): Promise<void> {
  const info = FONTS[font];
  if (!info.bundled || typeof document === "undefined") return;
  const first = info.family.split(",")[0];
  await Promise.race([
    document.fonts.load(`650 32px ${first}`).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 1_500)),
  ]);
}
