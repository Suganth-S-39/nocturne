// Tests for what tray and hotkey actions change in the settings.
import { describe, expect, it } from "vitest";
import { STYLE_IDS } from "../scenes/ids";
import { DEFAULT_SETTINGS } from "../settings/settings";
import { settingsPatchFor } from "./actions";

describe("settingsPatchFor", () => {
  it("picks a style or mode from the tray, ignoring unknown ones", () => {
    expect(settingsPatchFor("style", "web", DEFAULT_SETTINGS)).toEqual({ style: "web" });
    expect(settingsPatchFor("style", "nope", DEFAULT_SETTINGS)).toBeNull();
    expect(settingsPatchFor("mode", "overlay", DEFAULT_SETTINGS)).toEqual({ mode: "overlay" });
    expect(settingsPatchFor("mode", "sideways", DEFAULT_SETTINGS)).toBeNull();
  });

  it("toggles Lock", () => {
    expect(settingsPatchFor("lock", undefined, DEFAULT_SETTINGS)).toEqual({ locked: true });
    const locked = { ...DEFAULT_SETTINGS, locked: true };
    expect(settingsPatchFor("lock", undefined, locked)).toEqual({ locked: false });
  });

  it("steps through the styles, wrapping around", () => {
    const first = { ...DEFAULT_SETTINGS, style: STYLE_IDS[0] };
    const last = { ...DEFAULT_SETTINGS, style: STYLE_IDS[STYLE_IDS.length - 1] };
    expect(settingsPatchFor("nextStyle", undefined, first)).toEqual({ style: STYLE_IDS[1] });
    expect(settingsPatchFor("prevStyle", undefined, first)).toEqual({ style: last.style });
    expect(settingsPatchFor("nextStyle", undefined, last)).toEqual({ style: STYLE_IDS[0] });
  });

  it("leaves other actions to the bridge", () => {
    for (const action of ["resync", "syncEarlier", "settings", "hiddenToTray"]) {
      expect(settingsPatchFor(action, undefined, DEFAULT_SETTINGS)).toBeNull();
    }
  });
});
