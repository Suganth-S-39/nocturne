// Root component: the stage (animated background + lyric scene) under the
// frameless window's title bar, plus the lyrics panel (Ctrl+Shift+L), notices
// and the Debug HUD (Ctrl+Shift+H). Dev builds add the simulator
// (Ctrl+Shift+D), loaded on demand so release builds don't contain it.
import { lazy, Suspense } from "react";
import { DebugHud } from "./ui/DebugHud";
import { LyricsPanel } from "./ui/LyricsPanel";
import { Stage } from "./ui/Stage";
import { TitleBar } from "./ui/TitleBar";
import { Toast } from "./ui/Toast";
import { useSyncHotkeys } from "./ui/useSyncHotkeys";
import "./App.css";

const Simulator = import.meta.env.DEV ? lazy(() => import("./dev/Simulator")) : null;

export function App() {
  useSyncHotkeys();
  return (
    <div className="app">
      <Stage />
      <LyricsPanel />
      <Toast />
      <TitleBar />
      <DebugHud />
      {Simulator && (
        <Suspense fallback={null}>
          <Simulator />
        </Suspense>
      )}
    </div>
  );
}
