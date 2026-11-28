// Tests for the frontend playback clock: extrapolation, pausing, slewing
// small corrections, snapping seeks / track changes / long frame gaps.
import { describe, expect, it } from "vitest";
import { type ClockSample, MAX_SLEW, PlaybackClock, SNAP_THRESHOLD_MS } from "./clock";

const FRAME = 16;
const NOW_UNIX = 1_000_000;

function playing(positionMs: number, trackKey = "a", sampledAtUnixMs = NOW_UNIX): ClockSample {
  return { trackKey, positionMs, sampledAtUnixMs, rate: 1 };
}

function started(positionMs: number): PlaybackClock {
  const clock = new PlaybackClock();
  clock.update(playing(positionMs), NOW_UNIX, 0);
  clock.tick(0);
  return clock;
}

describe("PlaybackClock", () => {
  it("shows 0 before the first update", () => {
    expect(new PlaybackClock().tick(100)).toBe(0);
  });

  it("starts at the backend position and advances in real time", () => {
    const clock = new PlaybackClock();
    clock.update(playing(10_000), NOW_UNIX, 500);
    expect(clock.tick(500)).toBe(10_000);
    expect(clock.tick(516)).toBe(10_016);
    expect(clock.tick(532)).toBe(10_032);
  });

  it("accounts for the time between sampling and receiving", () => {
    const clock = new PlaybackClock();
    // Sampled 40 ms before it arrived.
    clock.update(playing(10_000, "a", NOW_UNIX - 40), NOW_UNIX, 500);
    expect(clock.tick(500)).toBe(10_040);
  });

  it("holds still while paused", () => {
    const clock = new PlaybackClock();
    clock.update(
      { trackKey: "a", positionMs: 5_000, sampledAtUnixMs: NOW_UNIX, rate: 0 },
      NOW_UNIX,
      0,
    );
    expect(clock.tick(0)).toBe(5_000);
    expect(clock.tick(FRAME)).toBe(5_000);
    expect(clock.tick(10_000)).toBe(5_000);
  });

  it("slews small corrections instead of jumping", () => {
    const clock = started(10_000);
    // The backend now says the song is 100 ms further along than shown.
    clock.update(playing(10_100), NOW_UNIX, 0);
    let shown = clock.tick(FRAME);
    expect(shown).toBeCloseTo(10_000 + FRAME * (1 + MAX_SLEW), 6);
    for (let t = 2 * FRAME; t <= 2_000; t += FRAME) {
      const previous = shown;
      shown = clock.tick(t);
      const step = shown - previous;
      // Never faster or slower than ±8 %, never past the target.
      expect(step).toBeLessThanOrEqual(FRAME * (1 + MAX_SLEW) + 1e-9);
      expect(step).toBeGreaterThanOrEqual(FRAME * (1 - MAX_SLEW) - 1e-9);
      expect(shown).toBeLessThanOrEqual(clock.targetAt(t) + 1e-9);
    }
    // Caught up within about 1.3 s.
    expect(shown).toBeCloseTo(clock.targetAt(2_000), 6);
  });

  it("slews when running ahead, too", () => {
    const clock = started(10_000);
    clock.update(playing(9_950), NOW_UNIX, 0);
    expect(clock.tick(FRAME)).toBeCloseTo(10_000 + FRAME * (1 - MAX_SLEW), 6);
  });

  it("snaps differences of 150 ms or more, like seeks", () => {
    const clock = started(10_000);
    clock.update(playing(10_000 + SNAP_THRESHOLD_MS + 10), NOW_UNIX, 0);
    expect(clock.tick(FRAME)).toBe(10_000 + SNAP_THRESHOLD_MS + 10 + FRAME);
    // Seeking backwards.
    clock.update(playing(2_000), NOW_UNIX, FRAME);
    expect(clock.tick(2 * FRAME)).toBe(2_000 + FRAME);
  });

  it("snaps on a new track even when the positions are close", () => {
    const clock = started(1_000);
    clock.update(playing(1_050, "b"), NOW_UNIX, 0);
    expect(clock.tick(FRAME)).toBe(1_050 + FRAME);
  });

  it("snaps after a long gap between frames", () => {
    const clock = started(10_000);
    clock.update(playing(10_100), NOW_UNIX, 0);
    expect(clock.tick(1_000)).toBe(11_100);
  });

  it("returns the same position when a frame is asked for twice", () => {
    const clock = started(10_000);
    const first = clock.tick(FRAME);
    expect(clock.tick(FRAME)).toBe(first);
  });

  it("clears when nothing is playing", () => {
    const clock = started(10_000);
    clock.update(null, NOW_UNIX, 0);
    expect(clock.tick(FRAME)).toBe(0);
  });
});
