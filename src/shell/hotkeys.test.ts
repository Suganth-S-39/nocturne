// Tests for the hotkey rules: which combos are allowed, how a key press is
// read and shown, duplicates, and cleaning saved bindings.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_HOTKEYS,
  comboFromEvent,
  comboLabel,
  duplicateActions,
  isValidCombo,
  sanitizeHotkeys,
} from "./hotkeys";

const press = (
  code: string,
  mods: { ctrl?: boolean; alt?: boolean; shift?: boolean; win?: boolean },
) => ({
  code,
  ctrlKey: mods.ctrl ?? false,
  altKey: mods.alt ?? false,
  shiftKey: mods.shift ?? false,
  metaKey: mods.win ?? false,
});

describe("hotkeys", () => {
  it("allows Ctrl, Alt or Win with one key, nothing that would steal typing", () => {
    for (const combo of Object.values(DEFAULT_HOTKEYS)) expect(isValidCombo(combo)).toBe(true);
    expect(isValidCombo("alt+shift+F7")).toBe(true);
    expect(isValidCombo("super+Space")).toBe(true);
    expect(isValidCombo("KeyL")).toBe(false);
    expect(isValidCombo("shift+KeyL")).toBe(false);
    expect(isValidCombo("ctrl+ctrl+KeyL")).toBe(false);
    expect(isValidCombo("ctrl+alt+")).toBe(false);
    expect(isValidCombo("ctrl+alt+Pause")).toBe(false);
    expect(isValidCombo(42)).toBe(false);
  });

  it("reads a key press by its physical key", () => {
    expect(comboFromEvent(press("KeyL", { ctrl: true, alt: true }))).toBe("ctrl+alt+KeyL");
    expect(comboFromEvent(press("ArrowRight", { ctrl: true, alt: true, shift: true }))).toBe(
      "ctrl+alt+shift+ArrowRight",
    );
    // Only modifiers so far: keep waiting.
    expect(comboFromEvent(press("ControlLeft", { ctrl: true }))).toBeNull();
    expect(comboFromEvent(press("AltRight", { alt: true }))).toBeNull();
  });

  it("shows combos the way they're written on keys", () => {
    expect(comboLabel("ctrl+alt+KeyL")).toBe("Ctrl+Alt+L");
    expect(comboLabel("ctrl+alt+ArrowLeft")).toBe("Ctrl+Alt+←");
    expect(comboLabel("ctrl+alt+BracketRight")).toBe("Ctrl+Alt+]");
    expect(comboLabel("super+shift+Digit0")).toBe("Win+Shift+0");
    expect(comboLabel(null)).toBe("Off");
  });

  it("points out keys used twice, in any modifier order", () => {
    const hotkeys = { ...DEFAULT_HOTKEYS, nextStyle: "alt+ctrl+KeyL" };
    expect([...duplicateActions(hotkeys)]).toEqual(["nextStyle"]);
    expect(duplicateActions(DEFAULT_HOTKEYS).size).toBe(0);
  });

  it("keeps saved bindings that are fine, off ones off, and fixes broken ones", () => {
    const saved = sanitizeHotkeys({ lock: null, nextStyle: "ctrl+shift+KeyN", prevStyle: "KeyP" });
    expect(saved.lock).toBeNull();
    expect(saved.nextStyle).toBe("ctrl+shift+KeyN");
    expect(saved.prevStyle).toBe(DEFAULT_HOTKEYS.prevStyle);
    expect(sanitizeHotkeys("garbage")).toEqual(DEFAULT_HOTKEYS);
  });
});
