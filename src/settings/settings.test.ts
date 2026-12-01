// Tests for reading saved settings safely.
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, MAX_RECENT_COLORS, sanitize, withRecentColor } from "./settings";

describe("sanitize", () => {
  it("gives the defaults for nothing or garbage", () => {
    expect(sanitize(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitize("nonsense")).toEqual(DEFAULT_SETTINGS);
    expect(sanitize({ style: 42, font: "comic-sans", mode: "tiny" })).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values and drops unknown keys", () => {
    const settings = sanitize({
      style: "lens",
      font: "jost",
      keepAwake: true,
      matchDisplay: true,
      mystery: "dropped",
    });
    expect(settings.style).toBe("lens");
    expect(settings.font).toBe("jost");
    expect(settings.keepAwake).toBe(true);
    expect(settings.matchDisplay).toBe(true);
    expect(sanitize({ autoSync: false }).autoSync).toBe(false);
    expect(sanitize({}).autoSync).toBe(true);
    expect(sanitize({ iconStyle: "emoji" }).iconStyle).toBe("emoji");
    expect(sanitize({ iconStyle: "clipart" }).iconStyle).toBe("glyph");
    expect("mystery" in settings).toBe(false);
  });

  it("clamps the size and rejects non-numbers", () => {
    expect(sanitize({ sizeScale: 5 }).sizeScale).toBe(2);
    expect(sanitize({ sizeScale: 0.1 }).sizeScale).toBe(0.5);
    expect(sanitize({ sizeScale: "big" }).sizeScale).toBe(1);
    expect(sanitize({ sizeScale: Number.NaN }).sizeScale).toBe(1);
  });

  it("accepts only hex colours, upper-cased", () => {
    const settings = sanitize({
      colors: { text: "#ffcc00", highlight: "#FFFFFFB8", secondary: "red" },
    });
    expect(settings.colors).toEqual({ text: "#FFCC00", highlight: "#FFFFFFB8", secondary: null });
  });

  it("cleans the recent colours", () => {
    const recent = sanitize({ recentColors: ["#aaaaaa", "#AAAAAA", "bad", 7, "#bbbbbb"] });
    expect(recent.recentColors).toEqual(["#AAAAAA", "#BBBBBB"]);
  });

  it("reads your own background, refusing paths and clamping the darkening", () => {
    const ok = sanitize({
      background: "custom",
      customBackground: "night sky.jpg",
      customDim: 0.6,
    });
    expect(ok).toMatchObject({
      background: "custom",
      customBackground: "night sky.jpg",
      customDim: 0.6,
    });
    expect(sanitize({ customBackground: "../secrets.png" }).customBackground).toBeNull();
    expect(sanitize({ customBackground: "C:\\pics\\a.png" }).customBackground).toBeNull();
    expect(sanitize({ customBackground: "pics\\a.png" }).customBackground).toBeNull();
    expect(sanitize({ customDim: 3 }).customDim).toBe(0.85);
    expect(sanitize({ customDim: -1 }).customDim).toBe(0);
    expect(sanitize({ customDim: "dark" }).customDim).toBe(0.4);
  });

  it("reads the Phase 6 window settings", () => {
    const settings = sanitize({
      mode: "overlay",
      background: "transparent",
      closeToTray: false,
      fullscreenMonitor: "\\\\.\\DISPLAY2",
      hotkeys: { toggleVisible: "ctrl+shift+KeyH", lock: null },
      toldAboutTray: true,
    });
    expect(settings.mode).toBe("overlay");
    expect(settings.background).toBe("transparent");
    expect(settings.closeToTray).toBe(false);
    expect(settings.fullscreenMonitor).toBe("\\\\.\\DISPLAY2");
    expect(settings.hotkeys.toggleVisible).toBe("ctrl+shift+KeyH");
    expect(settings.hotkeys.lock).toBeNull();
    expect(settings.hotkeys.nextStyle).toBe(DEFAULT_SETTINGS.hotkeys.nextStyle);
    expect(settings.toldAboutTray).toBe(true);
    // Closing to the tray is on unless you turn it off.
    expect(sanitize({}).closeToTray).toBe(true);
    expect(sanitize({ fullscreenMonitor: 3 }).fullscreenMonitor).toBeNull();
  });
});

describe("withRecentColor", () => {
  it("moves a colour to the front without duplicates and caps the list", () => {
    expect(withRecentColor(["#111111", "#222222"], "#222222")).toEqual(["#222222", "#111111"]);
    const full = Array.from({ length: MAX_RECENT_COLORS }, (_, i) => `#00000${i}`);
    expect(withRecentColor(full, "#ffffff")).toHaveLength(MAX_RECENT_COLORS);
    expect(withRecentColor(full, "#ffffff")[0]).toBe("#FFFFFF");
  });
});
