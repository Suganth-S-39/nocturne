// Text measurement for scenes that lay words out themselves. Uses a canvas
// (no DOM layout), and the same font stack and per-character fallback as the
// page, so widths match the rendered words.

/** Returns a function giving a text's width in ems for this font. */
export function emMeasurer(fontFamily: string, weight: number): (text: string) => number {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return (text) => text.length * 0.55;
  const SIZE = 100;
  context.font = `${weight} ${SIZE}px ${fontFamily}`;
  return (text) => context.measureText(text).width / SIZE;
}
