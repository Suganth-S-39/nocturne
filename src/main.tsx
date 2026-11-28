// Frontend entry point: loads global styles, sets the document title, starts
// following the media thread and lyrics service, and mounts the React root.
// React only drives UI chrome; the lyric scenes and the background run in the
// director's requestAnimationFrame loop (engine/director.ts). Dev builds also
// print frame-timing stats to the terminal (dev/perfLog.ts).
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { connectPlaybackClock } from "./engine/playback";
import { lyricsStore } from "./lyrics/lyricsStore";
import { mediaStore } from "./media/mediaStore";
import { APP_NAME } from "./meta";
import "./theme/chrome.css";
import "./styles/global.css";

document.title = APP_NAME;

// App-lifetime singletons, started outside React so StrictMode's double
// effects in development can't subscribe twice.
connectPlaybackClock();
void mediaStore.start();
void lyricsStore.start();
if (import.meta.env.DEV) void import("./dev/perfLog").then((perf) => perf.startPerfLog());

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("index.html is missing the #root element");
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
