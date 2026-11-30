// What a tray or hotkey action changes in your settings (Phase 6). Pure, so
// it's unit-tested; the bridge (bridge.ts) applies the result and handles the
// actions that aren't settings (resync, nudging the sync, opening a panel).

import { STYLE_IDS, type StyleId } from "../scenes/ids";
import type { ScreenMode, Settings } from "../settings/settings";

const MODES: readonly ScreenMode[] = ["window", "fullscreen", "overlay"];

/** The settings change an action asks for, or null if it isn't one. */
export function settingsPatchFor(
  action: string,
  value: string | undefined,
  settings: Settings,
): Partial<Settings> | null {
  switch (action) {
    case "style":
      return STYLE_IDS.includes(value as StyleId) ? { style: value as StyleId } : null;
    case "mode":
      return MODES.includes(value as ScreenMode) ? { mode: value as ScreenMode } : null;
    case "lock":
      return { locked: !settings.locked };
    case "nextStyle":
    case "prevStyle": {
      const step = action === "nextStyle" ? 1 : -1;
      const at = STYLE_IDS.indexOf(settings.style);
      const next = (at + step + STYLE_IDS.length) % STYLE_IDS.length;
      return { style: STYLE_IDS[next] };
    }
    default:
      return null;
  }
}
