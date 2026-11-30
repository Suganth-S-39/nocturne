// Auto-sync's maths (DECISIONS D-055): how far a lyrics file's timing is from
// the singing in the song. The audio side (src-tauri/src/audio) sends 100
// measures a second, each at a song position: the voice-band energy of the
// centre channel (`mid`) and of the sides (`side`), and the centre's attacks
// (`flux`). Lead vocals sit in the centre, so centre-minus-sides energy rises
// while someone sings.
//
// 1. Coarse: slide the lyrics' "someone is singing" pattern (their line
//    spans) over that voice signal, ±3 s in 20 ms steps, and keep the shift
//    that correlates best.
// 2. Fine: around it (±200 ms), line the line starts up with the attacks.
//
// It only answers when one shift clearly beats every other (a repeating song
// structure can make two shifts look alike), and only after enough singing.
// Pure functions, so it's unit-tested on synthetic songs.

import type { Line } from "../lyrics/types";

export interface AudioFrame {
  /** Song position, ms. */
  pos: number;
  mid: number;
  side: number;
  flux: number;
}

export interface SyncEstimate {
  /** Same convention as the manual offset: lyrics time = position + offset. */
  offsetMs: number;
  /** 0..1: how clearly the best shift beat the best clearly different one. */
  confidence: number;
  /** Correlation at the best shift, and at its strongest rival. */
  fit: number;
  rival: number;
  /** How much singing the estimate is based on, ms. */
  singingMs: number;
}

export const SEARCH_MS = 3_000;
export const STEP_MS = 20;
/** Shifts this far or more from the best count as different answers. */
const RIVAL_GAP_MS = 300;
/** Don't answer before this much singing has been heard. */
export const MIN_SINGING_MS = 12_000;
const FINE_RANGE_MS = 200;
/** Fit taken off per second of shift (see the coarse search). */
const PRIOR_PER_S = 0.008;
/** Spread of each line start in the attack pattern. */
const ONSET_SIGMA_MS = 50;

/** The best shift, or null when there isn't enough to go on. */
export function estimateOffset(lines: Line[], frames: AudioFrame[]): SyncEstimate | null {
  const lyric = lines.filter((line) => line.kind === "lyric" && line.end > line.start);
  if (lyric.length < 3 || frames.length < 200) return null;

  // 1. The audio, in 20 ms bins of song position.
  let first = Infinity;
  let last = -Infinity;
  for (const f of frames) {
    first = Math.min(first, f.pos);
    last = Math.max(last, f.pos);
  }
  const origin = Math.floor(first / STEP_MS) * STEP_MS;
  const bins = Math.floor((last - origin) / STEP_MS) + 1;
  const mid = new Float64Array(bins);
  const side = new Float64Array(bins);
  const flux = new Float64Array(bins);
  const count = new Uint16Array(bins);
  for (const f of frames) {
    const b = Math.floor((f.pos - origin) / STEP_MS);
    mid[b] += f.mid;
    side[b] += f.side;
    flux[b] += f.flux;
    count[b] += 1;
  }
  const heard: number[] = [];
  for (let b = 0; b < bins; b++) if (count[b] > 0) heard.push(b);
  if (heard.length < 200) return null;

  // Voice signal: centre energy the sides don't explain, on a log scale.
  const mids = heard.map((b) => mid[b] / count[b]);
  const floor = median(mids) * 1e-3 + 1e-12;
  const voice = robustZ(
    heard.map((b) => Math.log(Math.max(mid[b] - side[b], 0) / count[b] + floor)),
  );
  const attacks = robustZ(heard.map((b) => flux[b] / count[b]));

  // 2. The lyrics on the same grid, wide enough for every shift.
  const span = bins + (2 * SEARCH_MS) / STEP_MS;
  const gridStart = origin - SEARCH_MS;
  const singing = new Uint8Array(span);
  const onsets = new Float64Array(span);
  const reach = Math.ceil((3 * ONSET_SIGMA_MS) / STEP_MS);
  for (const line of lyric) {
    const from = Math.max(0, Math.floor((line.start - gridStart) / STEP_MS));
    const to = Math.min(span, Math.ceil((line.end - gridStart) / STEP_MS));
    for (let i = from; i < to; i++) singing[i] = 1;
    const at = (line.start - gridStart) / STEP_MS;
    for (let i = Math.floor(at) - reach; i <= Math.ceil(at) + reach; i++) {
      if (i < 0 || i >= span) continue;
      const d = ((i - at) * STEP_MS) / ONSET_SIGMA_MS;
      onsets[i] += Math.exp(-0.5 * d * d);
    }
  }
  // Index into the grid for heard bin b at shift k (k = 0 is −SEARCH_MS).
  const shifts = (2 * SEARCH_MS) / STEP_MS + 1;
  const singingMs = heard.reduce((n, b) => n + singing[b + SEARCH_MS / STEP_MS], 0) * STEP_MS;
  if (singingMs < MIN_SINGING_MS) return null;

  // 3. Coarse: correlation of the voice with the singing pattern per shift.
  // A gentle preference for small shifts: files are usually only a little off,
  // so when two shifts fit about equally, the smaller one wins.
  const fits = new Float64Array(shifts);
  for (let k = 0; k < shifts; k++) {
    const shiftS = Math.abs(k * STEP_MS - SEARCH_MS) / 1000;
    fits[k] = correlation(voice, (j) => singing[heard[j] + k]) - PRIOR_PER_S * shiftS;
  }
  let best = 0;
  for (let k = 1; k < shifts; k++) if (fits[k] > fits[best]) best = k;
  // Continuous singing (no pauses in what was heard) says nothing about timing.
  if (fits[best] + PRIOR_PER_S * (SEARCH_MS / 1000) <= 0.001) return null;
  // The rival is the best *other peak* (a repeating song structure makes
  // these), not the slope of the best one.
  const gap = RIVAL_GAP_MS / STEP_MS;
  let rival = 0;
  for (let k = 0; k < shifts; k++) {
    const peak =
      (k === 0 || fits[k] >= fits[k - 1]) && (k === shifts - 1 || fits[k] >= fits[k + 1]);
    if (peak && Math.abs(k - best) >= gap) rival = Math.max(rival, fits[k]);
  }

  // 4. Fine: line starts against the attacks, near the coarse answer.
  let fine = best;
  const near = FINE_RANGE_MS / STEP_MS;
  let fineFit = correlation(attacks, (j) => onsets[heard[j] + best]);
  const atBest = fineFit;
  for (let k = Math.max(0, best - near); k <= Math.min(shifts - 1, best + near); k++) {
    const r = correlation(attacks, (j) => onsets[heard[j] + k]);
    if (r > fineFit) {
      fineFit = r;
      fine = k;
    }
  }
  // Only trust the attacks when they clearly prefer another spot.
  if (fineFit - atBest < 0.02) fine = best;

  const fit = fits[best];
  return {
    offsetMs: fine * STEP_MS - SEARCH_MS,
    confidence: fit > 0 ? clamp01((fit - rival) / fit) : 0,
    fit,
    rival,
    singingMs,
  };
}

/** Pearson correlation of `x` with `y(j)` over the same indices. */
function correlation(x: Float64Array, y: (j: number) => number): number {
  const n = x.length;
  let sy = 0;
  let syy = 0;
  let sxy = 0;
  for (let j = 0; j < n; j++) {
    const v = y(j);
    sy += v;
    syy += v * v;
    sxy += x[j] * v;
  }
  // x is already centred and scaled (robustZ), so only y needs it here.
  const meanY = sy / n;
  const varY = syy / n - meanY * meanY;
  if (varY <= 1e-12) return 0;
  let sx = 0;
  let sxx = 0;
  for (let j = 0; j < n; j++) {
    sx += x[j];
    sxx += x[j] * x[j];
  }
  const meanX = sx / n;
  const varX = sxx / n - meanX * meanX;
  if (varX <= 1e-12) return 0;
  return (sxy / n - meanX * meanY) / Math.sqrt(varX * varY);
}

/** Centred on the median, scaled by the median absolute deviation, clipped. */
function robustZ(values: number[]): Float64Array {
  const m = median(values);
  const mad = median(values.map((v) => Math.abs(v - m))) * 1.4826 + 1e-9;
  return Float64Array.from(values, (v) => Math.max(-4, Math.min(4, (v - m) / mad)));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
