// Your saved settings: loaded once at startup, before the first render, and
// written back shortly after each change to %APPDATA%\Nocturne\settings.json
// (tauri-plugin-store, next to the lyrics cache). Both windows (the main one
// and the floating one) share the same store, and each follows the other's
// changes. In a plain browser (the dev preview) they only live in memory. A
// tiny observable for React.

import { useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { dataDir, join } from "@tauri-apps/api/path";
import { load, type Store } from "@tauri-apps/plugin-store";
import { APP_NAME } from "../meta";
import { DEFAULT_SETTINGS, sanitize, type Settings } from "./settings";

const KEY = "settings";
/** Changes are written this long after the last one (sliders send many). */
const SAVE_DELAY_MS = 400;

class SettingsStore {
  private state: Settings = DEFAULT_SETTINGS;
  private store: Store | null = null;
  private readonly listeners = new Set<() => void>();

  readonly getState = (): Settings => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Reads the settings file. Call once, before the UI renders. */
  async load(): Promise<void> {
    if (!isTauri()) return;
    try {
      const path = await join(await dataDir(), APP_NAME, "settings.json");
      this.store = await load(path, { autoSave: SAVE_DELAY_MS, defaults: {} });
      this.state = sanitize(await this.store.get(KEY));
      // The other window saves to the same store: follow its changes.
      await this.store.onKeyChange(KEY, (value) => this.adopt(value));
    } catch (error) {
      console.error("Settings couldn't be loaded; using the defaults.", error);
    }
  }

  /** Settings saved by the other window (our own saves come back unchanged). */
  private adopt(raw: unknown): void {
    const next = sanitize(raw);
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  update(patch: Partial<Settings>): void {
    const next = sanitize({ ...this.state, ...patch });
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.state = next;
    for (const listener of this.listeners) listener();
    this.store?.set(KEY, next).catch((error: unknown) => {
      console.error("Settings couldn't be saved.", error);
    });
  }
}

export const settingsStore = new SettingsStore();

/** The current settings; re-renders when they change. */
export function useSettings(): Settings {
  return useSyncExternalStore(settingsStore.subscribe, settingsStore.getState);
}
