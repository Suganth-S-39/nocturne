// Sync hotkeys that work anywhere in the window: Ctrl+Alt+← / → move the
// lyrics later / earlier by 100 ms, Ctrl+Alt+0 resets the song's offset.
// Physical key codes, so they work on any keyboard layout.
import { useEffect } from "react";
import { lyricsStore } from "../lyrics/lyricsStore";

export function useSyncHotkeys(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.altKey) return;
      const action = {
        ArrowLeft: () => lyricsStore.nudge(-100),
        ArrowRight: () => lyricsStore.nudge(100),
        Digit0: () => lyricsStore.resetOffset(),
      }[event.code];
      if (action) {
        event.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
