// Frontend entry point: loads global styles and fonts, sets the document
// title, reads your saved settings, starts following the media thread and
// lyrics service, and mounts the React root. React only drives UI chrome; the
// lyric scenes and the background run in the director's requestAnimationFrame
// loop (engine/director.ts). Dev builds also print frame-timing stats to the
// terminal (dev/perfLog.ts).
//
// The floating window loads this same page (Phase 6) and shows only the
// lyrics. Auto-sync and the link to the tray and hotkeys run in the main
// window alone, so nothing happens twice.
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { backgroundLibrary } from "./backgrounds/library";
import { connectPlaybackClock } from "./engine/playback";
import { lyricsStore } from "./lyrics/lyricsStore";
import { mediaStore } from "./media/mediaStore";
import { APP_NAME } from "./meta";
import { OverlayApp } from "./overlay/OverlayApp";
import { settingsStore } from "./settings/settingsStore";
import { shellBridge } from "./shell/bridge";
import { prewarmCardScenes } from "./ui/gallery/cardScenes";
import { isFloatingWindow } from "./shell/window";
import { autoSync } from "./sync/autoSync";
import "./theme/chrome.css";
import "./styles/fonts.css";
import "./styles/global.css";

document.title = APP_NAME;
const floating = isFloatingWindow();
if (floating) document.documentElement.classList.add("is-overlay");

// App-lifetime singletons, started outside React so StrictMode's double
// effects in development can't subscribe twice.
connectPlaybackClock();
void mediaStore.start();
void lyricsStore.start();
void backgroundLibrary.start();
if (!floating) {
  void autoSync.start();
  if (import.meta.env.DEV) void import("./dev/perfLog").then((perf) => perf.startPerfLog());
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("index.html is missing the #root element");
}
const root = rootElement;

// Render with your settings from the first frame; never wait long for them.
const SETTINGS_WAIT_MS = 800;
const loading = settingsStore.load();
// The tray and windows follow your real settings, never the stand-in defaults.
// The gallery's cards are built in idle moments once the app has settled, so
// the gallery opens instantly.
const CARDS_AFTER_MS = 3_000;
if (!floating) {
  void loading.then(() => {
    shellBridge.start();
    window.setTimeout(prewarmCardScenes, CARDS_AFTER_MS);
  });
}
void Promise.race([loading, new Promise((resolve) => setTimeout(resolve, SETTINGS_WAIT_MS))]).then(
  () => {
    ReactDOM.createRoot(root).render(
      <React.StrictMode>{floating ? <OverlayApp /> : <App />}</React.StrictMode>,
    );
  },
);
