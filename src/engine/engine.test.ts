// Tests for the engine primitives: easing curves, stable hashing, the demo,
// and the frame pacing on high-refresh screens.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_LOOP_MS, demoDoc, demoTime } from "./demo";
import { clamp01, cubicBezier, easeEnter, easeExit, progress, smoothstep } from "./easing";
import { onFrame, refreshesPerUpdate, setSuspended } from "./frameLoop";
import { hash32, random01, randomIn } from "./hash";

describe("frame loop suspension", () => {
  afterEach(() => {
    setSuspended(false);
    vi.unstubAllGlobals();
  });

  it("asks for no frames while suspended and resumes afterwards", () => {
    const pending = new Set<number>();
    let next = 1;
    vi.stubGlobal("requestAnimationFrame", () => {
      pending.add(next);
      return next++;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => pending.delete(id));

    const stop = onFrame(() => {});
    expect(pending.size).toBe(1);
    setSuspended(true);
    expect(pending.size).toBe(0); // the requested frame was cancelled
    const second = onFrame(() => {});
    expect(pending.size).toBe(0); // a new listener doesn't wake it either
    setSuspended(false);
    expect(pending.size).toBe(1);
    stop();
    second();
    expect(pending.size).toBe(0);
  });
});

describe("refreshesPerUpdate", () => {
  it("keeps updates at 60 fps or more, evenly spaced", () => {
    const fps = (hz: number) => hz / refreshesPerUpdate(1000 / hz);
    expect(fps(60)).toBe(60);
    expect(fps(75)).toBe(75);
    expect(fps(90)).toBe(90);
    expect(fps(120)).toBe(60);
    expect(fps(144)).toBe(72);
    expect(fps(165)).toBe(82.5);
    expect(fps(240)).toBe(60);
    // A slightly fast 120 Hz estimate still halves.
    expect(refreshesPerUpdate(8.2)).toBe(2);
  });
});

describe("easing", () => {
  it("starts at 0 and ends at 1", () => {
    for (const ease of [easeEnter, easeExit]) {
      expect(ease(0)).toBe(0);
      expect(ease(1)).toBe(1);
      expect(ease(-1)).toBe(0);
      expect(ease(2)).toBe(1);
    }
  });

  it("is monotonic", () => {
    let previous = 0;
    for (let x = 0.01; x <= 1; x += 0.01) {
      const y = easeEnter(x);
      expect(y).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = y;
    }
  });

  it("matches the CSS curves' character", () => {
    // Expo-out rushes in: well past half-way at 25 % of the time.
    expect(easeEnter(0.25)).toBeGreaterThan(0.7);
    // The exit curve barely moves at first.
    expect(easeExit(0.25)).toBeLessThan(0.05);
    // A linear bezier is the identity.
    const linear = cubicBezier(0, 0, 1, 1);
    expect(linear(0.37)).toBeCloseTo(0.37, 5);
  });

  it("has well-behaved helpers", () => {
    expect(clamp01(1.5)).toBe(1);
    expect(progress(150, 100, 100)).toBe(0.5);
    expect(progress(99, 100, 0)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
  });
});

describe("hash", () => {
  it("is stable and spread out", () => {
    expect(hash32(42)).toBe(hash32(42));
    expect(random01(7, 1)).toBe(random01(7, 1));
    expect(random01(7, 1)).not.toBe(random01(7, 2));
    expect(random01(7, 1)).not.toBe(random01(8, 1));
    let sum = 0;
    for (let i = 0; i < 2_000; i++) {
      const value = random01(i, 3);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      sum += value;
    }
    expect(sum / 2_000).toBeGreaterThan(0.45);
    expect(sum / 2_000).toBeLessThan(0.55);
    const angle = randomIn(3, 0, -2, 2);
    expect(angle).toBeGreaterThanOrEqual(-2);
    expect(angle).toBeLessThan(2);
  });
});

describe("demo", () => {
  it("is a timed document of the four demo lines plus a break", () => {
    const doc = demoDoc();
    expect(doc.lines.filter((l) => l.kind === "lyric")).toHaveLength(4);
    expect(doc.lines.some((l) => l.kind === "gap")).toBe(true);
    expect(doc.lines.at(-1)!.end).toBeLessThanOrEqual(DEMO_LOOP_MS);
  });

  it("loops", () => {
    expect(demoTime(1_000, 0)).toBe(1_000);
    expect(demoTime(DEMO_LOOP_MS + 500, 0)).toBe(500);
    expect(demoTime(0, 500)).toBe(DEMO_LOOP_MS - 500);
  });
});
