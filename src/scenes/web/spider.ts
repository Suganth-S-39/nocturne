// The Web style's spider: an original, deliberately simple geometric figure.
// It has an oval abdomen, a smaller oval head and eight two-part legs,
// facing +x (it's rotated to face the way it walks). The legs swing in two
// alternating sets of four as it walks, driven by the distance walked, so
// they move only while it does. Pure geometry: sizes in px.

/** Where each pair of legs points, in degrees from straight ahead. */
const LEG_ANGLES = [38, 76, 112, 148];
/** How much each lower leg bends back from its upper part, in degrees. */
const BEND = 30;
/** How far a leg swings either way while walking, in degrees. */
const SWING = 13;

/** The body: abdomen and head ellipses (centre and radii), for a spider of size `s`. */
export function spiderBody(s: number): { cx: number; cy: number; rx: number; ry: number }[] {
  return [
    { cx: -0.42 * s, cy: 0, rx: 0.46 * s, ry: 0.36 * s },
    { cx: 0.16 * s, cy: 0, rx: 0.26 * s, ry: 0.22 * s },
  ];
}

/**
 * The eight legs as SVG polyline points (hip, knee, foot), right side then
 * left, front to back, for a spider of size `s` whose legs are `phase`
 * cycles into their swing.
 */
export function spiderLegs(phase: number, s: number): string[] {
  const legs: string[] = [];
  const f = (n: number) => n.toFixed(2);
  for (const side of [1, -1]) {
    LEG_ANGLES.forEach((base, k) => {
      // Alternating sets: right 1 and 3 with left 2 and 4, and the other four.
      const inSetA = (k % 2 === 0) === (side === 1);
      const swing = Math.sin(2 * Math.PI * phase + (inSetA ? 0 : Math.PI)) * SWING;
      const upper = ((base + swing) * Math.PI) / 180;
      const lower = ((base + swing + BEND) * Math.PI) / 180;
      const hip = { x: 0.16 * s - 0.04 * s * k, y: side * 0.1 * s };
      const knee = {
        x: hip.x + Math.cos(upper) * 0.62 * s,
        y: hip.y + side * Math.sin(upper) * 0.62 * s,
      };
      const foot = {
        x: knee.x + Math.cos(lower) * 0.72 * s,
        y: knee.y + side * Math.sin(lower) * 0.72 * s,
      };
      legs.push(`${f(hip.x)},${f(hip.y)} ${f(knee.x)},${f(knee.y)} ${f(foot.x)},${f(foot.y)}`);
    });
  }
  return legs;
}
