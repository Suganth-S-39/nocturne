// Your own backgrounds (Screen ▸ Background ▸ Your own): the images and
// videos Rust keeps in %APPDATA%\Nocturne\backgrounds\ (src-tauri/src/
// backgrounds.rs), adding them (Windows' file picker, or files dropped on the
// window) and removing them, and the address each one is served at.
// A tiny observable, so the stage and the Screen panel both follow it.

import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { lyricsStore } from "../lyrics/lyricsStore";
import { settingsStore } from "../settings/settingsStore";

export type BackgroundKind = "image" | "video";

export interface BackgroundFile {
  name: string;
  kind: BackgroundKind;
  bytes: number;
}

export interface LibraryState {
  /** Newest first. */
  files: BackgroundFile[];
  /** Copying files in (a long video takes a moment). */
  adding: boolean;
}

const ADDED_EVENT = "backgrounds://added";

/** Where a background is served (the app's built-in server; Windows maps the scheme to http://<scheme>.localhost). */
export function backgroundUrl(name: string): string {
  return `http://background.localhost/${encodeURIComponent(name)}`;
}

class BackgroundLibrary {
  private state: LibraryState = { files: [], adding: false };
  private readonly listeners = new Set<() => void>();
  private started = false;

  readonly getState = (): LibraryState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Loads the list and follows files dropped on the window. Once per window. */
  async start(): Promise<void> {
    if (this.started || !isTauri()) return;
    this.started = true;
    await listen<{ names: string[]; error: string | null }>(ADDED_EVENT, (event) => {
      const { names, error } = event.payload;
      if (error) lyricsStore.showNotice(error, true);
      void this.added(names);
    });
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const files = await invoke<BackgroundFile[]>("backgrounds_list").catch(() => []);
    this.set({ files });
  }

  /** Windows' file picker; what you pick is copied in and the first becomes your background. */
  async add(): Promise<void> {
    if (this.state.adding) return;
    this.set({ adding: true });
    try {
      const names = await invoke<string[]>("backgrounds_add");
      await this.added(names);
    } catch (error) {
      lyricsStore.showNotice(String(error), true);
    } finally {
      this.set({ adding: false });
    }
  }

  /** Deletes Nocturne's copy; if it was showing, the next one (or none) takes over. */
  async remove(name: string): Promise<void> {
    try {
      await invoke("backgrounds_remove", { name });
    } catch (error) {
      lyricsStore.showNotice(String(error), true);
    }
    await this.refresh();
    if (settingsStore.getState().customBackground === name) {
      settingsStore.update({ customBackground: this.state.files[0]?.name ?? null });
    }
  }

  find(name: string | null): BackgroundFile | null {
    return name ? (this.state.files.find((file) => file.name === name) ?? null) : null;
  }

  private async added(names: string[]): Promise<void> {
    await this.refresh();
    if (names.length === 0) return;
    settingsStore.update({ background: "custom", customBackground: names[0] });
    lyricsStore.showNotice(
      names.length === 1 ? `Added ${names[0]}` : `Added ${names.length} backgrounds`,
    );
  }

  private set(patch: Partial<LibraryState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

export const backgroundLibrary = new BackgroundLibrary();

export function useBackgrounds(): LibraryState {
  return useSyncExternalStore(backgroundLibrary.subscribe, backgroundLibrary.getState);
}
