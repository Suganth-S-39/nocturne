// How the gallery introduces each style: a category and one line, written for
// Nocturne (PROMPT.md §11.2 asks for our own descriptions).

import type { StyleId } from "./ids";

export interface StyleInfo {
  category: "Kinetic text" | "Animated scene" | "Chat view";
  description: string;
}

export const STYLE_INFO: Readonly<Record<StyleId, StyleInfo>> = {
  driftWall: {
    category: "Kinetic text",
    description: "Each word pins itself to a leaning wall, the newest on a strip of tape.",
  },
  lens: {
    category: "Kinetic text",
    description: "Three words slide under a magnifying lens; the one being sung swells.",
  },
  glyph: {
    category: "Kinetic text",
    description: "A short stack of words, with a small picture beside the ones that have one.",
  },
  lensGlyph: {
    category: "Kinetic text",
    description: "The magnifying lens and the pictures, together.",
  },
  terminal: {
    category: "Animated scene",
    description: "The lyrics typed out as code, a red cursor keeping time.",
  },
  terminalGlyph: {
    category: "Animated scene",
    description: "The code view, with colour icons and the odd comment line.",
  },
  branches: {
    category: "Animated scene",
    description: "A line draws itself across the screen and every word grows on a branch.",
  },
  constellation: {
    category: "Animated scene",
    description: "Every word becomes a star, and each line its own constellation.",
  },
  web: {
    category: "Animated scene",
    description: "Each line spins a web, and a small spider walks to the word being sung.",
  },
  thread: {
    category: "Chat view",
    description: "The song as a chat, one message bubble per line.",
  },
};
