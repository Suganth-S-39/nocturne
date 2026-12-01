// One requestAnimationFrame loop for everything that moves with the song.
// It ticks the playback clock once per frame and hands the position to each
// subscriber. It runs only while someone is subscribed (browsers also pause
// it while the window is minimized), so a subscriber that unsubscribes when
// nothing moves (the director, while paused) lets the app go fully idle.
// Observers see frames without keeping the loop alive (the dev frame log).
//
// On high-refresh screens it updates on every 2nd (or 3rd, 4th…) screen
// refresh, whichever keeps it at 60 fps or more: 72 fps on a 144 Hz screen,
// 60 on 120 Hz or 240 Hz. Slow kinetic text gains little from more, while
// every update costs the GPU a full redraw; even spacing keeps motion smooth.
// The "Match my display" setting turns this off (every refresh).

import { playbackClock } from "./playback";

export interface Frame {
  /** requestAnimationFrame timestamp (performance.now() time base). */
  now: number;
  /** Song position shown this frame, in ms (without the lyrics offset). */
  positionMs: number;
}

type FrameListener = (frame: Frame) => void;

/** Updates never come closer together than this (60 fps), give or take. */
const TARGET_INTERVAL_MS = 1000 / 60;

const listeners = new Set<FrameListener>();
const observers = new Set<FrameListener>();
let handle = 0;
/** Estimated time between screen refreshes. */
let refreshMs = TARGET_INTERVAL_MS;
let lastRefresh: number | null = null;
let refreshCount = 0;
let matchDisplay = false;
let suspended = false;

/** How many screen refreshes per update for a refresh interval (pure, tested). */
export function refreshesPerUpdate(intervalMs: number): number {
  return Math.max(1, Math.floor(TARGET_INTERVAL_MS / intervalMs + 0.1));
}

/** true: update on every screen refresh, however fast the screen is. */
export function setMatchDisplay(match: boolean): void {
  matchDisplay = match;
}

/**
 * Stops all frames while the window can't be seen (minimized), and restarts
 * them after. WebView2 keeps running animation frames for a minimized Tauri
 * window, so the app tells the loop itself (useChrome.ts).
 */
export function setSuspended(value: boolean): void {
  if (value === suspended) return;
  suspended = value;
  if (suspended && handle !== 0) {
    cancelAnimationFrame(handle);
    handle = 0;
  } else if (!suspended && handle === 0 && listeners.size > 0) {
    lastRefresh = null;
    handle = requestAnimationFrame(loop);
  }
  for (const listener of suspendListeners) listener(suspended);
}

const suspendListeners = new Set<(suspended: boolean) => void>();

/** Whether frames are stopped because the window can't be seen. */
export function isSuspended(): boolean {
  return suspended;
}

/** Hears when frames stop or restart for that reason (a background video pauses too). */
export function onSuspendChange(listener: (suspended: boolean) => void): () => void {
  suspendListeners.add(listener);
  return () => suspendListeners.delete(listener);
}

function loop(now: number): void {
  handle = suspended ? 0 : requestAnimationFrame(loop);
  if (lastRefresh !== null) {
    // Missed refreshes show up as double gaps: cap them so they don't skew it.
    const gap = Math.min(now - lastRefresh, refreshMs * 1.5);
    if (gap > 1) refreshMs += (gap - refreshMs) * 0.05;
  }
  lastRefresh = now;
  refreshCount += 1;
  if (!matchDisplay && refreshCount % refreshesPerUpdate(refreshMs) !== 0) return;
  const frame: Frame = { now, positionMs: playbackClock.tick(now) };
  for (const listener of listeners) listener(frame);
  for (const observer of observers) observer(frame);
}

/** The screen's refresh rate as measured by the loop, in Hz (dev HUD). */
export function displayRefreshHz(): number {
  return Math.round(1000 / refreshMs);
}

/** Calls `listener` every frame until the returned function is called. */
export function onFrame(listener: FrameListener): () => void {
  listeners.add(listener);
  if (handle === 0 && !suspended) {
    lastRefresh = null;
    handle = requestAnimationFrame(loop);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && handle !== 0) {
      cancelAnimationFrame(handle);
      handle = 0;
    }
  };
}

/** Like onFrame, but doesn't keep the loop running on its own. */
export function observeFrames(observer: FrameListener): () => void {
  observers.add(observer);
  return () => observers.delete(observer);
}
