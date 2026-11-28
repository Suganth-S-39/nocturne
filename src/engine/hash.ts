// Deterministic "randomness" for scenes. The same seed always gives the same
// value, so a word's tilt or offset never depends on what happened before:
// layouts stay identical after seeking (PROMPT.md §8.1).

/** lowbias32 integer hash (Chris Wellons). */
export function hash32(value: number): number {
  let x = value | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** A stable number in [0, 1) for `seed` (e.g. a word's index) and `salt`. */
export function random01(seed: number, salt = 0): number {
  return hash32(hash32(seed) ^ Math.imul(salt + 1, 0x9e3779b1)) / 4294967296;
}

/** A stable number in [min, max). */
export function randomIn(seed: number, salt: number, min: number, max: number): number {
  return min + (max - min) * random01(seed, salt);
}
