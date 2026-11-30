// The main window's link to Nocturne's place in Windows (Phase 6; Rust side:
// src-tauri/src/shell). It mirrors the settings the tray and the windows
// depend on (`shell_sync`), registers your hotkeys and keeps Windows' answer
// for each, and carries out what the tray and the hotkeys ask for. Only the
// main window runs it, so every action happens once. A tiny observable for
// the Screen panel (hotkey problems, Start with Windows, monitors) and for
// pausing while the window is covered.

import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { lyricsStore } from "../lyrics/lyricsStore";
import { mediaStore } from "../media/mediaStore";
import { STYLE_IDS, STYLE_NAMES } from "../scenes/ids";
import { settingsStore } from "../settings/settingsStore";
import { uiStore } from "../ui/uiStore";
import { settingsPatchFor } from "./actions";
import { HOTKEY_ACTIONS, comboLabel, type HotkeyAction } from "./hotkeys";

export interface MonitorInfo {
  name: string;
  width: number;
  height: number;
  primary: boolean;
  current: boolean;
}

export interface ShellView {
  /** Per action: Windows' answer when it was registered. */
  hotkeyProblems: Partial<Record<HotkeyAction, string>>;
  /** "Start with Windows" (null until known). */
  autostart: boolean | null;
  monitors: MonitorInfo[];
  /** The main window is completely covered by others. */
  covered: boolean;
}

interface BindingResult {
  action: HotkeyAction;
  ok: boolean;
  problem: string | null;
}

class ShellBridge {
  private view: ShellView = { hotkeyProblems: {}, autostart: null, monitors: [], covered: false };
  private readonly listeners = new Set<() => void>();
  private lastSync = "";
  private lastHotkeys = "";
  private trayNoteDue = false;

  readonly getState = (): ShellView => this.view;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Starts the link (main window only). */
  start(): void {
    if (!isTauri()) return;
    settingsStore.subscribe(() => this.sync());
    this.sync();
    void this.refreshAutostart();
    void listen<{ action: string; value?: string }>("shell://action", (event) =>
      this.act(event.payload.action, event.payload.value),
    );
    void listen<boolean>("window://covered", (event) => this.set({ covered: event.payload }));
    // The tray note waits until you can see the window again.
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && this.trayNoteDue) {
        this.trayNoteDue = false;
        const unhide = comboLabel(settingsStore.getState().hotkeys.toggleVisible);
        lyricsStore.showNotice(
          `Nocturne kept running in the tray. Click its icon${
            unhide === "Off" ? "" : ` or press ${unhide}`
          } to show it; Screen ▸ Close button changes this.`,
        );
      }
    });
  }

  async setAutostart(enabled: boolean): Promise<void> {
    try {
      const now = await invoke<boolean>("autostart_set", { enabled });
      this.set({ autostart: now });
    } catch (error) {
      lyricsStore.showNotice(String(error), true);
      void this.refreshAutostart();
    }
  }

  /** While you record a new shortcut, no hotkey fires (so any combo can be recorded). */
  pauseHotkeys(): void {
    if (!isTauri()) return;
    this.lastHotkeys = "";
    void invoke("hotkeys_set", { bindings: [] });
  }

  resumeHotkeys(): void {
    if (!isTauri()) return;
    this.sync();
  }

  async refreshMonitors(): Promise<void> {
    if (!isTauri()) return;
    this.set({ monitors: await invoke<MonitorInfo[]>("monitors_list") });
  }

  private async refreshAutostart(): Promise<void> {
    this.set({ autostart: await invoke<boolean>("autostart_get") });
  }

  /** Mirrors the settings the native side needs, and the hotkeys, when they change. */
  private sync(): void {
    const settings = settingsStore.getState();
    const state = {
      mode: settings.mode,
      locked: settings.locked,
      style: settings.style,
      styles: STYLE_IDS.map((id) => ({ id, name: STYLE_NAMES[id] })),
      closeToTray: settings.closeToTray,
    };
    const synced = JSON.stringify(state);
    if (synced !== this.lastSync) {
      this.lastSync = synced;
      void invoke("shell_sync", { state });
    }
    const hotkeys = JSON.stringify(settings.hotkeys);
    if (hotkeys !== this.lastHotkeys) {
      this.lastHotkeys = hotkeys;
      void this.registerHotkeys();
    }
  }

  private async registerHotkeys(): Promise<void> {
    const { hotkeys } = settingsStore.getState();
    const bindings = HOTKEY_ACTIONS.map((action) => ({ action, keys: hotkeys[action] }));
    const results = await invoke<BindingResult[]>("hotkeys_set", { bindings });
    const problems: ShellView["hotkeyProblems"] = {};
    for (const result of results) {
      if (!result.ok && result.problem) problems[result.action] = result.problem;
    }
    this.set({ hotkeyProblems: problems });
  }

  /** A tray or hotkey action. */
  private act(action: string, value: string | undefined): void {
    const patch = settingsPatchFor(action, value, settingsStore.getState());
    if (patch) {
      settingsStore.update(patch);
      return;
    }
    switch (action) {
      case "syncEarlier":
        lyricsStore.nudge(100);
        break;
      case "syncLater":
        lyricsStore.nudge(-100);
        break;
      case "syncReset":
        lyricsStore.resetOffset();
        break;
      case "resync":
        void mediaStore.resync();
        void lyricsStore.refetch();
        break;
      case "settings":
        uiStore.set({ view: "stage", panel: "screen" });
        break;
      case "autostart":
        void this.refreshAutostart();
        break;
      case "hiddenToTray":
        if (!settingsStore.getState().toldAboutTray) {
          this.trayNoteDue = true;
          settingsStore.update({ toldAboutTray: true });
        }
        break;
    }
  }

  private set(patch: Partial<ShellView>): void {
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }
}

export const shellBridge = new ShellBridge();

export function useShell(): ShellView {
  return useSyncExternalStore(shellBridge.subscribe, shellBridge.getState);
}
