// Small DOM helpers shared by the SVG-drawn styles.

export const SVG_NS = "http://www.w3.org/2000/svg";

export function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

/** A radial glow that fades from `currentColor` to clear, for halos. */
export function glowGradient(id: string): SVGRadialGradientElement {
  const glow = svgEl("radialGradient", { id });
  glow.append(
    svgEl("stop", { offset: "0", "stop-color": "currentColor", "stop-opacity": "0.6" }),
    svgEl("stop", { offset: "0.3", "stop-color": "currentColor", "stop-opacity": "0.2" }),
    svgEl("stop", { offset: "1", "stop-color": "currentColor", "stop-opacity": "0" }),
  );
  return glow;
}

/**
 * Writes a value only when it changed since the last write under that name,
 * so steady frames touch nothing.
 */
export function writer(values: Record<string, string>) {
  return (name: string, value: string, apply: (v: string) => void): void => {
    if (values[name] === value) return;
    apply(value);
    values[name] = value;
  };
}

/** Removes (and forgets) the drawn items whose key isn't in `keep`. */
export function dropUnless<K, V>(items: Map<K, V>, keep: Set<K>, remove: (item: V) => void): void {
  for (const [key, item] of items) {
    if (!keep.has(key)) {
      remove(item);
      items.delete(key);
    }
  }
}
