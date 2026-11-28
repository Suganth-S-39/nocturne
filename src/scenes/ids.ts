// Style identifiers in gallery order (PROMPT.md §10) and their display
// names. scenes/registry.ts maps each id to its Scene implementation.

export const STYLE_IDS = [
  "driftWall",
  "lens",
  "glyph",
  "lensGlyph",
  "terminal",
  "terminalGlyph",
  "branches",
  "web",
  "constellation",
  "thread",
] as const;

export type StyleId = (typeof STYLE_IDS)[number];

export const STYLE_NAMES: Readonly<Record<StyleId, string>> = {
  driftWall: "Drift Wall",
  lens: "Lens",
  glyph: "Glyph",
  lensGlyph: "Lens Glyph",
  terminal: "Terminal",
  terminalGlyph: "Terminal Glyph",
  branches: "Branches",
  web: "Web",
  constellation: "Constellation",
  thread: "Thread",
};
