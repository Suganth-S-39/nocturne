// The top bar (PROMPT.md §11.1): the app name, the Size · Font · Screen ·
// Colors menu in the centre, the source pill (your music apps) and the
// utility pill (Lock, Resync) on the right, then the window buttons. The
// whole strip drags the window, except while Lock is on. One panel opens at
// a time below the pills; Esc or a click outside closes it.
import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow, type Window } from "@tauri-apps/api/window";
import { lyricsStore } from "../../lyrics/lyricsStore";
import { mediaStore } from "../../media/mediaStore";
import { APP_NAME } from "../../meta";
import { settingsStore, useSettings } from "../../settings/settingsStore";
import { uiStore, useUiValue, type PanelId } from "../uiStore";
import { LockIcon, SyncIcon } from "./icons";
import { ColorsPanel, FontPanel, ScreenPanel, SizePanel } from "./panels";
import { SourcePanel, SourcePill } from "./SourcePill";
import "./chrome.css";

const MENU: { id: PanelId; label: string }[] = [
  { id: "size", label: "Size" },
  { id: "font", label: "Font" },
  { id: "screen", label: "Screen" },
  { id: "colors", label: "Colors" },
];

/** The native window, or null when the UI runs in a plain browser. */
export function nativeWindow(): Window | null {
  return isTauri() ? getCurrentWindow() : null;
}

export function TopBar() {
  const panel = useUiValue((s) => s.panel);
  const { locked, mode } = useSettings();
  const draggable = !(locked && mode === "window");
  const drag = draggable ? { "data-tauri-drag-region": "" } : {};
  const barRef = useRef<HTMLElement>(null);

  // Esc or a click outside the bar (and its panel) closes the panel.
  useEffect(() => {
    if (!panel) return;
    const onPointer = (event: PointerEvent) => {
      if (!barRef.current?.contains(event.target as Node)) uiStore.closePanel();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        uiStore.closePanel();
      }
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [panel]);

  return (
    <header
      ref={barRef}
      className={`topbar${draggable ? "" : " is-locked"}`}
      data-chrome=""
      {...drag}
    >
      <span className="topbar__name" {...drag}>
        {APP_NAME}
      </span>
      <nav className="pill topbar__menu" aria-label="Settings">
        {MENU.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`pill__item${panel === item.id ? " is-active" : ""}`}
            aria-expanded={panel === item.id}
            onClick={() => uiStore.togglePanel(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
      <div className="topbar__right" {...drag}>
        <div className="topbar__pills">
          <SourcePill />
          <UtilityPill />
        </div>
        <WindowControls locked={!draggable} />
      </div>
      {panel && (
        <div className="panel-host" role="dialog" aria-label={`${panel} panel`}>
          {panel === "size" && <SizePanel />}
          {panel === "font" && <FontPanel />}
          {panel === "screen" && <ScreenPanel />}
          {panel === "colors" && <ColorsPanel />}
          {panel === "source" && <SourcePanel />}
        </div>
      )}
    </header>
  );
}

function UtilityPill() {
  const { locked } = useSettings();
  const [spinning, setSpinning] = useState(false);

  useEffect(() => {
    if (!spinning) return;
    const timer = setTimeout(() => setSpinning(false), 900);
    return () => clearTimeout(timer);
  }, [spinning]);

  return (
    <div className="pill">
      <button
        type="button"
        className={`pill__icon${locked ? " is-active" : ""}`}
        aria-pressed={locked}
        title={locked ? "Unlock the window" : "Lock the window's size and position"}
        onClick={() => settingsStore.update({ locked: !locked })}
      >
        <LockIcon open={!locked} />
      </button>
      <button
        type="button"
        className={`pill__icon${spinning ? " is-spinning" : ""}`}
        title="Resync: re-read the player and look the lyrics up again"
        onClick={() => {
          setSpinning(true);
          void mediaStore.resync();
          void lyricsStore.refetch();
        }}
      >
        <SyncIcon />
      </button>
    </div>
  );
}

function WindowControls({ locked }: { locked: boolean }) {
  const [maximized, setMaximized] = useState(false);

  // Keep the maximize/restore glyph in sync, including Win+Up, snapping and
  // double-clicks on the drag region.
  useEffect(() => {
    const win = nativeWindow();
    if (!win) return;
    let disposed = false;
    const sync = () => {
      void win.isMaximized().then((value) => {
        if (!disposed) setMaximized(value);
      });
    };
    sync();
    const unlisten = win.onResized(sync);
    return () => {
      disposed = true;
      void unlisten.then((stop) => stop());
    };
  }, []);

  return (
    <div className="window-controls">
      <button
        type="button"
        className="window-controls__button"
        aria-label="Minimize"
        onClick={() => void nativeWindow()?.minimize()}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0.5 5h9" />
        </svg>
      </button>
      <button
        type="button"
        className="window-controls__button"
        aria-label={maximized ? "Restore" : "Maximize"}
        disabled={locked}
        onClick={() => void nativeWindow()?.toggleMaximize()}
      >
        {maximized ? (
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2.5 2.5V0.5h7v7h-2" />
            <rect x="0.5" y="2.5" width="7" height="7" />
          </svg>
        ) : (
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <rect x="0.5" y="0.5" width="9" height="9" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="window-controls__button window-controls__button--close"
        aria-label="Close"
        onClick={() => void nativeWindow()?.close()}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
        </svg>
      </button>
    </div>
  );
}
