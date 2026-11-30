// Window-wide chrome behaviour, as React hooks used once by App:
// - auto-hide: after 2.5 s without the mouse moving, the controls fade out
//   (300 ms) and come back on the next move (PROMPT.md §11.1);
// - no animation while the window is minimized;
// - the Screen and Lock settings applied to the native window;
// - "keep the display on" while music plays;
// - view keys: G (or scrolling down) opens the gallery, Esc steps back.
import { useEffect } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { setSuspended } from "../../engine/frameLoop";
import { useMediaState } from "../../media/mediaStore";
import { settingsStore, useSettings } from "../../settings/settingsStore";
import { shellBridge } from "../../shell/bridge";
import { uiStore, useUiValue } from "../uiStore";
import { nativeWindow } from "./TopBar";

const HIDE_AFTER_MS = 2_500;

export function useAutoHide(): void {
  const { autoHide } = useSettings();
  const view = useUiValue((s) => s.view);
  const panel = useUiValue((s) => s.panel);
  const active = autoHide && view === "stage" && panel === null;

  useEffect(() => {
    const body = document.body;
    if (!active) {
      body.classList.remove("chrome-hidden");
      return;
    }
    let timer = 0;
    let overChrome = false;
    const schedule = () => {
      window.clearTimeout(timer);
      body.classList.remove("chrome-hidden");
      timer = window.setTimeout(() => {
        if (!overChrome) body.classList.add("chrome-hidden");
      }, HIDE_AFTER_MS);
    };
    const onOver = (event: PointerEvent) => {
      overChrome = (event.target as Element | null)?.closest("[data-chrome]") !== null;
    };
    schedule();
    window.addEventListener("pointermove", schedule);
    window.addEventListener("pointerdown", schedule);
    window.addEventListener("keydown", schedule);
    window.addEventListener("pointerover", onOver);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", schedule);
      window.removeEventListener("pointerdown", schedule);
      window.removeEventListener("keydown", schedule);
      window.removeEventListener("pointerover", onOver);
      body.classList.remove("chrome-hidden");
    };
  }, [active]);
}

/**
 * No animation at all while the window is minimized, hidden or completely
 * covered by other windows (PROMPT.md §12, §15): WebView2 doesn't pause it by
 * itself for a minimized Tauri window, and the native side reports covering.
 */
export function useSuspendWhenHidden(): void {
  useEffect(() => {
    const win = nativeWindow();
    let disposed = false;
    let minimized = false;
    const apply = () =>
      setSuspended(minimized || document.hidden || shellBridge.getState().covered);
    const stopCovered = shellBridge.subscribe(apply);
    const check = () => {
      if (!win) return apply();
      void win.isMinimized().then((value) => {
        if (disposed) return;
        minimized = value;
        apply();
      });
    };
    check();
    document.addEventListener("visibilitychange", apply);
    const stops = win ? [win.onResized(check), win.onFocusChanged(check)] : [];
    return () => {
      disposed = true;
      stopCovered();
      document.removeEventListener("visibilitychange", apply);
      for (const stop of stops) void stop.then((unlisten) => unlisten());
      setSuspended(false);
    };
  }, []);
}

/** Always on top, full screen (on your chosen monitor) and Lock, applied to the window. */
export function useWindowSettings(): void {
  const { alwaysOnTop, mode, locked, fullscreenMonitor } = useSettings();

  useEffect(() => {
    void nativeWindow()?.setAlwaysOnTop(alwaysOnTop);
  }, [alwaysOnTop]);

  useEffect(() => {
    if (!isTauri()) return;
    void invoke("window_fullscreen", {
      on: mode === "fullscreen",
      monitor: fullscreenMonitor,
    }).catch((error: unknown) => console.error("Full screen didn't change.", error));
  }, [mode, fullscreenMonitor]);

  // Window mode Lock: no resizing or maximizing (dragging is off in the top bar).
  useEffect(() => {
    const win = nativeWindow();
    const lock = locked && mode === "window";
    void win?.setResizable(!lock);
    void win?.setMaximizable(!lock);
  }, [locked, mode]);
}

/** Keeps the display on while music plays, if the setting is on. */
export function useKeepAwake(): void {
  const { keepAwake } = useSettings();
  const { track, playback } = useMediaState();
  const playing = track !== null && playback?.isPlaying === true;
  const enabled = keepAwake && playing;

  useEffect(() => {
    if (isTauri()) void invoke("power_set_keep_awake", { enabled });
  }, [enabled]);
}

/** G toggles the gallery, scrolling down on the stage opens it, Esc steps back. */
export function useViewKeys(): void {
  useEffect(() => {
    const typing = (target: EventTarget | null) =>
      target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

    const openGallery = () => {
      uiStore.set({ view: "gallery", galleryStyle: settingsStore.getState().style, panel: null });
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || typing(event.target) || event.ctrlKey || event.altKey) return;
      const { view, panel } = uiStore.getState();
      if (event.code === "KeyG" && !event.shiftKey) {
        event.preventDefault();
        if (view === "gallery") uiStore.set({ view: "stage" });
        else openGallery();
      } else if (event.key === "Escape" && !panel) {
        if (view === "gallery") uiStore.set({ view: "stage" });
        else if (settingsStore.getState().mode === "fullscreen") {
          settingsStore.update({ mode: "window" });
        }
      }
    };

    let wheel = 0;
    const onWheel = (event: WheelEvent) => {
      const { view, panel } = uiStore.getState();
      if (view !== "stage" || panel) return;
      if ((event.target as Element | null)?.closest("[data-chrome], .lyrics, .sim, .hud")) return;
      wheel = Math.max(0, wheel + event.deltaY);
      if (wheel > 120) {
        wheel = 0;
        openGallery();
      }
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
    };
  }, []);
}
