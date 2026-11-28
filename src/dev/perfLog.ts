// Dev builds: every 5 s of animation, prints frame-timing stats to the
// terminal running `tauri dev` (through the dev_log command), so the real
// app's performance can be checked without opening devtools. Reports the
// frame rate, slow frames (> 25 ms apart: at least one missed 60 Hz frame)
// and the director's own cost per frame. It only observes frames, so while
// the director sleeps (paused) nothing runs and nothing is printed.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { directorCost } from "../engine/director";
import { observeFrames } from "../engine/frameLoop";

const REPORT_MS = 5_000;
/** Longer gaps mean the loop was asleep, not slow. */
const SLEEP_GAP_MS = 250;

export function startPerfLog(): void {
  if (!isTauri()) return;
  let windowStart: number | null = null;
  let last: number | null = null;
  let frames = 0;
  let slow = 0;
  let worst = 0;
  let asleep = 0;
  observeFrames(({ now }) => {
    if (last !== null) {
      const gap = now - last;
      if (gap > SLEEP_GAP_MS) {
        asleep += gap;
      } else {
        if (gap > 25) slow += 1;
        worst = Math.max(worst, gap);
      }
    }
    last = now;
    windowStart ??= now;
    frames += 1;
    const elapsed = now - windowStart;
    if (elapsed < REPORT_MS) return;
    const cost = directorCost.take();
    const awake = Math.max(1, elapsed - asleep);
    const message =
      `fps ${((frames * 1000) / awake).toFixed(1)} · slow frames ${slow} · ` +
      `worst gap ${worst.toFixed(1)} ms · director ${cost.average.toFixed(2)} ms avg, ` +
      `${cost.max.toFixed(2)} ms max` +
      (asleep > 0 ? ` · asleep ${(asleep / 1000).toFixed(1)} s` : "");
    void invoke("dev_log", { message });
    windowStart = now;
    frames = 0;
    slow = 0;
    worst = 0;
    asleep = 0;
  });
}
