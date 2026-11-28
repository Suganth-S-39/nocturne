// Maps each style id to its scene. Styles that aren't built yet get the
// stand-in scene, so every id works everywhere (simulator, switching).

import type { Scene } from "../engine/scene";
import { BasicScene } from "./basic/BasicScene";
import { DriftWallScene } from "./driftWall/DriftWallScene";
import type { StyleId } from "./ids";

/** The styles with their real scene; the rest use the stand-in. */
export const BUILT_STYLES: ReadonlySet<StyleId> = new Set<StyleId>(["driftWall"]);

export function createScene(id: StyleId): Scene {
  switch (id) {
    case "driftWall":
      return new DriftWallScene();
    default:
      return new BasicScene(id);
  }
}
