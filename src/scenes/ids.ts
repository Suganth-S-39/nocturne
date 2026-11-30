// Style identifiers in gallery order and their display names. The order is
// PROMPT.md §10's, except that Constellation comes before Web (your call, and
// the Phase 5 build order). scenes/registry.ts maps each id to its Scene.

export const STYLE_IDS = [
  "driftWall",
  "lens",
  "glyph",
  "lensGlyph",
  "terminal",
  "terminalGlyph",
  "branches",
  "constellation",
  "web",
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
