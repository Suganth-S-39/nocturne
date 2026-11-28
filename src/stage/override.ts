// The stage normally follows the live player. In dev builds the simulator
// (Ctrl+Shift+D) can take over: while it's open it sets this override and
// Stage.tsx shows what it says instead. Kept separate so release builds
// carry none of the simulator's code.

import type { PositionSource, StageContent } from "../engine/director";
import type { StyleId } from "../scenes/ids";

export interface StageOverride {
  style: StyleId;
  content: StageContent;
  paused: boolean;
  position: PositionSource;
  sizeScale: number;
}

type Listener = () => void;

let current: StageOverride | null = null;
const listeners = new Set<Listener>();

export const stageOverride = {
  get: (): StageOverride | null => current,
  set(next: StageOverride | null): void {
    current = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
