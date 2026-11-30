// Which window this page is: the main one, or the floating one (Phase 6).
// Both load the same page; the floating window's label tells them apart. In
// a plain browser (the dev preview), `?floating` shows the floating look.

import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const FLOATING_LABEL = "overlay";

export function isFloatingWindow(): boolean {
  if (!isTauri()) return new URLSearchParams(window.location.search).has("floating");
  return getCurrentWindow().label === FLOATING_LABEL;
}
