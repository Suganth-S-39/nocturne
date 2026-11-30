// Root component: the stage (animated background + lyric scene), the gallery
// (press G), the top bar with its panels, the lyrics list (Ctrl+Shift+L),
// notices and the Debug HUD (Ctrl+Shift+H). Dev builds add the simulator
// (Ctrl+Shift+D), loaded on demand so release builds don't contain it.
import { lazy, Suspense } from "react";
import { TopBar } from "./ui/chrome/TopBar";
import {
  useAutoHide,
  useKeepAwake,
  useSuspendWhenHidden,
  useViewKeys,
  useWindowSettings,
} from "./ui/chrome/useChrome";
import { DebugHud } from "./ui/DebugHud";
import { Gallery } from "./ui/gallery/Gallery";
import { LyricsPanel } from "./ui/LyricsPanel";
import { Stage } from "./ui/Stage";
import { Toast } from "./ui/Toast";
import { useUiValue } from "./ui/uiStore";
import { useSyncHotkeys } from "./ui/useSyncHotkeys";
import "./App.css";

const Simulator = import.meta.env.DEV ? lazy(() => import("./dev/Simulator")) : null;

export function App() {
  const view = useUiValue((s) => s.view);
  useSyncHotkeys();
  useSuspendWhenHidden();
  useAutoHide();
  useWindowSettings();
  useKeepAwake();
  useViewKeys();
  return (
    <div className={`app${view === "gallery" ? " is-gallery" : ""}`}>
      <Stage />
      <Gallery />
      <LyricsPanel />
      <Toast />
      <TopBar />
      <DebugHud />
      {Simulator && (
        <Suspense fallback={null}>
          <Simulator />
        </Suspense>
      )}
    </div>
  );
}
