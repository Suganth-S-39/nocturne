// Maps each style id to its scene. Styles that aren't built yet get the
// stand-in scene, so every id works everywhere (simulator, switching).

import type { Scene } from "../engine/scene";
import { BasicScene } from "./basic/BasicScene";
import { BranchesScene } from "./branches/BranchesScene";
import { ConstellationScene } from "./constellation/ConstellationScene";
import { DriftWallScene } from "./driftWall/DriftWallScene";
import { GlyphScene } from "./glyph/GlyphScene";
import { LensScene } from "./lens/LensScene";
import { TerminalScene } from "./terminal/TerminalScene";
import { ThreadScene } from "./thread/ThreadScene";
import { WebScene } from "./web/WebScene";
import type { StyleId } from "./ids";

/** The styles with their real scene; the rest use the stand-in. */
export const BUILT_STYLES: ReadonlySet<StyleId> = new Set<StyleId>([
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
]);

export function createScene(id: StyleId): Scene {
  switch (id) {
    case "driftWall":
      return new DriftWallScene();
    case "lens":
      return new LensScene();
    case "glyph":
      return new GlyphScene();
    case "lensGlyph":
      return new LensScene("lensGlyph");
    case "terminal":
      return new TerminalScene();
    case "terminalGlyph":
      return new TerminalScene("terminalGlyph");
    case "branches":
      return new BranchesScene();
    case "constellation":
      return new ConstellationScene();
    case "web":
      return new WebScene();
    case "thread":
      return new ThreadScene();
    default:
      return new BasicScene(id);
  }
}
