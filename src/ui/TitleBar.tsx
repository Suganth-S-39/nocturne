// Custom title bar for the frameless main window: a full-width drag region
// (double-click toggles maximize) with the app name on the left and
// minimize / maximize-restore / close on the right. Phase 4 adds the centre
// segmented pill and the source / utility pills.
import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow, type Window } from "@tauri-apps/api/window";
import { APP_NAME } from "../meta";
import "./TitleBar.css";

/** The native window handle, or null when the UI runs in a plain browser. */
function nativeWindow(): Window | null {
  return isTauri() ? getCurrentWindow() : null;
}

export function TitleBar() {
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
    <header className="titlebar" data-tauri-drag-region>
      <span className="titlebar__name" data-tauri-drag-region>
        {APP_NAME}
      </span>
      <div className="titlebar__controls">
        <button
          type="button"
          className="titlebar__button"
          aria-label="Minimize"
          onClick={() => void nativeWindow()?.minimize()}
        >
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0.5 5h9" />
          </svg>
        </button>
        <button
          type="button"
          className="titlebar__button"
          aria-label={maximized ? "Restore" : "Maximize"}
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
          className="titlebar__button titlebar__button--close"
          aria-label="Close"
          onClick={() => void nativeWindow()?.close()}
        >
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
          </svg>
        </button>
      </div>
    </header>
  );
}
