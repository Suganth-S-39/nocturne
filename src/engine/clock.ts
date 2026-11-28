// Frontend playback clock (PROMPT.md §4.2): follows the backend's position
// model and advances it smoothly every frame.
//
// The media thread sends "position P at wall-clock time T, moving at rate R"
// on every change and once a second while playing; between updates the
// position is extrapolated. When an update disagrees with what's on screen by
// less than 150 ms, the shown position is slewed (sped up or slowed down by at
// most 8 %) so it never visibly jumps. Bigger differences, seeks, track
// changes and long gaps between frames snap. All times are passed in, so the
// behaviour is unit-tested (clock.test.ts).

/** Differences at least this big snap instead of slewing. */
export const SNAP_THRESHOLD_MS = 150;
/** Slewing changes the speed by at most this fraction. */
export const MAX_SLEW = 0.08;
/** Frames further apart than this (window hidden, debugger) snap. */
export const MAX_FRAME_GAP_MS = 250;

export interface ClockSample {
  /** A different key means a new track, which always snaps. */
  trackKey: string | null;
  positionMs: number;
  /** Wall-clock time (Unix ms) at which `positionMs` was true. */
  sampledAtUnixMs: number;
  /** How fast the position advances: 0 while paused or stalled. */
  rate: number;
}

interface Target {
  trackKey: string | null;
  positionMs: number;
  /** `sampledAtUnixMs` translated into the performance.now() time base. */
  atPerfMs: number;
  rate: number;
}

export class PlaybackClock {
  private target: Target | null = null;
  private shownMs = 0;
  private lastFrameMs: number | null = null;

  /**
   * Takes a backend update. Pass `Date.now()` and `performance.now()` read
   * at the same moment, which translates the backend's wall-clock time into
   * the monotonic frame-time base.
   */
  update(sample: ClockSample | null, nowUnixMs: number, nowPerfMs: number): void {
    if (sample === null) {
      this.target = null;
      this.lastFrameMs = null;
      this.shownMs = 0;
      return;
    }
    if (this.target === null || this.target.trackKey !== sample.trackKey) {
      this.lastFrameMs = null; // snap on the next frame
    }
    this.target = {
      trackKey: sample.trackKey,
      positionMs: sample.positionMs,
      atPerfMs: nowPerfMs - (nowUnixMs - sample.sampledAtUnixMs),
      rate: sample.rate,
    };
  }

  /** Where the backend model says the song is at `perfMs`. */
  targetAt(perfMs: number): number {
    const target = this.target;
    if (target === null) return 0;
    return target.positionMs + Math.max(0, perfMs - target.atPerfMs) * target.rate;
  }

  /** Advances to the frame at `perfMs` and returns the position to show. */
  tick(perfMs: number): number {
    const target = this.target;
    if (target === null) return 0;
    const goal = this.targetAt(perfMs);
    const dt = this.lastFrameMs === null ? Infinity : perfMs - this.lastFrameMs;
    if (dt <= 0) return this.shownMs; // the same frame, asked twice
    this.lastFrameMs = perfMs;

    if (target.rate === 0 || dt > MAX_FRAME_GAP_MS) {
      this.shownMs = goal;
      return goal;
    }
    const free = this.shownMs + dt * target.rate; // where we'd be without correction
    const error = goal - free;
    if (Math.abs(error) >= SNAP_THRESHOLD_MS) {
      this.shownMs = goal;
    } else {
      const maxStep = dt * target.rate * MAX_SLEW;
      this.shownMs = free + Math.min(maxStep, Math.max(-maxStep, error));
    }
    return this.shownMs;
  }

  /** The position shown at the latest frame. */
  get positionMs(): number {
    return this.shownMs;
  }
}
