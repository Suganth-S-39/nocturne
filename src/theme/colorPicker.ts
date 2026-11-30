// Colour maths for the in-app colour picker (PROMPT.md §11.3): hex colours
// to hue / saturation / value / alpha and back, and reading what you type in
// the hex box. Pure functions.

export interface Hsva {
  /** 0–360 */
  h: number;
  /** 0–1 */
  s: number;
  /** 0–1 */
  v: number;
  /** 0–1 */
  a: number;
}

/** "#RRGGBB" or "#RRGGBBAA" (anything else reads as opaque white). */
export function hexToHsva(hex: string): Hsva {
  const clean = parseHexInput(hex) ?? "#FFFFFF";
  const n = (i: number) => Number.parseInt(clean.slice(i, i + 2), 16) / 255;
  const [r, g, b] = [n(1), n(3), n(5)];
  const a = clean.length === 9 ? n(7) : 1;
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let h = 0;
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max, a };
}

/** Opaque colours come out as "#RRGGBB", translucent ones as "#RRGGBBAA". */
export function hsvaToHex({ h, s, v, a }: Hsva): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const byte = (x: number) =>
    Math.round(Math.min(1, Math.max(0, x)) * 255)
      .toString(16)
      .padStart(2, "0");
  const alpha = Math.round(Math.min(1, Math.max(0, a)) * 255);
  return `#${byte(f(5))}${byte(f(3))}${byte(f(1))}${alpha < 255 ? byte(a) : ""}`.toUpperCase();
}

/** What you typed, as "#RRGGBB" / "#RRGGBBAA", or null if it isn't a colour. */
export function parseHexInput(text: string): string | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text.trim());
  if (!match) return null;
  const digits = match[1].length === 3 ? [...match[1]].map((d) => d + d).join("") : match[1];
  return `#${digits.toUpperCase()}`;
}
