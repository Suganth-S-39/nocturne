// A word's icon as a DOM element, for the DOM-drawn styles (Glyph, Terminal
// Glyph, Branches): Phosphor's filled glyph as inline SVG, coloured by CSS
// (`fill: currentColor`), or the matching Windows colour emoji.

import type { IconStyle } from "../engine/scene";
import { iconEmoji, iconPaths, type IconId } from "./icons";

const SVG_NS = "http://www.w3.org/2000/svg";

export function iconElement(icon: IconId, style: IconStyle, className: string): Element {
  if (style === "emoji") {
    const span = document.createElement("span");
    span.className = `${className} is-emoji`;
    span.textContent = iconEmoji(icon);
    return span;
  }
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  for (const d of iconPaths(icon)) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
