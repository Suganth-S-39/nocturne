// What the window shows right now (not saved): the stage or the gallery, the
// style being previewed in the gallery, and which panel is open (one at a
// time). A tiny observable, so the stage's director and React share it.

import { useSyncExternalStore } from "react";
import type { StyleId } from "../scenes/ids";

export type View = "stage" | "gallery";
export type PanelId = "size" | "font" | "screen" | "colors" | "source";

export interface UiState {
  view: View;
  /** The style shown in the gallery's hero. */
  galleryStyle: StyleId;
  panel: PanelId | null;
  /** The source whose panel is open (panel "source"). */
  sourceId: string | null;
  /** The gallery's live preview is (at least partly) on screen. */
  heroVisible: boolean;
}

class UiStore {
  private state: UiState = {
    view: "stage",
    galleryStyle: "driftWall",
    panel: null,
    sourceId: null,
    heroVisible: true,
  };
  private readonly listeners = new Set<() => void>();

  readonly getState = (): UiState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  set(patch: Partial<UiState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /** Opens `panel`, or closes it if it's already open. */
  togglePanel(panel: PanelId, sourceId: string | null = null): void {
    const { panel: open, sourceId: openSource } = this.state;
    const same = open === panel && (panel !== "source" || openSource === sourceId);
    this.set({ panel: same ? null : panel, sourceId: same ? null : sourceId });
  }

  closePanel(): void {
    if (this.state.panel) this.set({ panel: null, sourceId: null });
  }
}

export const uiStore = new UiStore();

export function useUi(): UiState {
  return useSyncExternalStore(uiStore.subscribe, uiStore.getState);
}

/**
 * One value from the UI state; re-renders only when that value changes (so
 * the gallery's preview scrolling in and out doesn't re-render the app).
 */
export function useUiValue<T extends string | boolean | null>(select: (state: UiState) => T): T {
  return useSyncExternalStore(uiStore.subscribe, () => select(uiStore.getState()));
}
