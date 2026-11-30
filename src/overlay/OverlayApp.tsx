// The floating window (PROMPT.md §12.3): just the lyrics, over whatever is
// behind them, on a soft gradient card or with no background at all (Clear,
// with a stronger text shadow). Unlocked, it shows a dashed outline and a
// small toolbar, and you drag it anywhere, or by its edges to resize it.
// Locked, clicks pass straight through (the native side makes it
// click-through), so it's unlocked with your hotkey or the tray icon.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { MouseEvent as ReactMouseEvent } from "react";
import { settingsStore, useSettings } from "../settings/settingsStore";
import { comboLabel } from "../shell/hotkeys";
import { Stage } from "../ui/Stage";
import { useSuspendWhenHidden } from "../ui/chrome/useChrome";
import "./overlay.css";

type Edge =
  "North" | "South" | "East" | "West" | "NorthEast" | "NorthWest" | "SouthEast" | "SouthWest";
const EDGES: Edge[] = [
  "North",
  "South",
  "East",
  "West",
  "NorthEast",
  "NorthWest",
  "SouthEast",
  "SouthWest",
];

function drag(event: ReactMouseEvent): void {
  if (event.button !== 0 || !isTauri()) return;
  event.preventDefault();
  void getCurrentWindow().startDragging();
}

function resize(edge: Edge) {
  return (event: ReactMouseEvent) => {
    if (event.button !== 0 || !isTauri()) return;
    event.preventDefault();
    event.stopPropagation();
    void getCurrentWindow().startResizeDragging(edge);
  };
}

export function OverlayApp() {
  const { locked, background } = useSettings();
  useSuspendWhenHidden();
  const clear = background === "transparent";
  return (
    <div className={`overlay${locked ? " is-locked" : ""}${clear ? " is-clear" : " is-card"}`}>
      <Stage floating />
      {!locked && <OverlayChrome clear={clear} />}
    </div>
  );
}

function OverlayChrome({ clear }: { clear: boolean }) {
  const { hotkeys } = useSettings();
  const unlock = comboLabel(hotkeys.lock);
  return (
    <>
      <div className="overlay__drag" onMouseDown={drag} title="Drag to move" />
      {EDGES.map((edge) => (
        <div
          key={edge}
          className={`overlay__edge overlay__edge--${edge}`}
          onMouseDown={resize(edge)}
        />
      ))}
      <div className="overlay__bar" role="toolbar" aria-label="Floating window">
        <button
          type="button"
          title={`Lock: clicks pass through to what's underneath. Unlock with ${
            unlock === "Off" ? "the tray icon" : `${unlock} or the tray icon`
          }.`}
          onClick={() => settingsStore.update({ locked: true })}
        >
          Lock
        </button>
        <button
          type="button"
          title="A wide strip along the bottom of the screen"
          onClick={() => void invoke("overlay_strip")}
        >
          Strip
        </button>
        <button
          type="button"
          title={clear ? "Put the lyrics on a gradient card" : "No background: just the lyrics"}
          onClick={() => settingsStore.update({ background: clear ? "gradient" : "transparent" })}
        >
          {clear ? "Card" : "Clear"}
        </button>
        <button
          type="button"
          title="Back to the main window"
          onClick={() => settingsStore.update({ mode: "window" })}
        >
          Window
        </button>
      </div>
    </>
  );
}
