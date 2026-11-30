// Global hotkeys (PROMPT.md §11.5): the actions, their default keys, and a
// key press turned into the "ctrl+alt+KeyL" form that Windows registers. Key
// names are the browser's physical key codes, so a binding means the same key
// on any keyboard layout. Pure, so it's unit-tested.

export const HOTKEY_ACTIONS = [
  "toggleVisible",
  "lock",
  "syncEarlier",
  "syncLater",
  "syncReset",
  "nextStyle",
  "prevStyle",
] as const;

export type HotkeyAction = (typeof HOTKEY_ACTIONS)[number];
export type Hotkeys = Record<HotkeyAction, string | null>;

export const HOTKEY_LABELS: Record<HotkeyAction, string> = {
  toggleVisible: "Show or hide",
  lock: "Lock or unlock",
  syncEarlier: "Lyrics earlier (+100 ms)",
  syncLater: "Lyrics later (−100 ms)",
  syncReset: "Reset the sync",
  nextStyle: "Next style",
  prevStyle: "Previous style",
};

export const DEFAULT_HOTKEYS: Hotkeys = {
  toggleVisible: "ctrl+alt+KeyL",
  lock: "ctrl+alt+KeyK",
  syncEarlier: "ctrl+alt+ArrowRight",
  syncLater: "ctrl+alt+ArrowLeft",
  syncReset: "ctrl+alt+Digit0",
  nextStyle: "ctrl+alt+BracketRight",
  prevStyle: "ctrl+alt+BracketLeft",
};

const MODIFIERS = ["ctrl", "alt", "shift", "super"] as const;
const KEY =
  /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-9]|2[0-4])|Arrow(Up|Down|Left|Right)|Bracket(Left|Right)|Minus|Equal|Semicolon|Quote|Backquote|Backslash|Comma|Period|Slash|Space|Enter|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Numpad[0-9]|Numpad(Add|Subtract|Multiply|Divide|Decimal|Enter))$/;

/** Whether `combo` can be a global hotkey: Ctrl, Alt or Win, plus one key. */
export function isValidCombo(combo: unknown): combo is string {
  if (typeof combo !== "string") return false;
  const parts = combo.split("+");
  const key = parts.pop() ?? "";
  if (!KEY.test(key) || new Set(parts).size !== parts.length) return false;
  if (!parts.every((part) => (MODIFIERS as readonly string[]).includes(part))) return false;
  // Without Ctrl, Alt or Win it would steal ordinary typing.
  return parts.includes("ctrl") || parts.includes("alt") || parts.includes("super");
}

/** A key press as a combo, or null while only modifier keys are down. */
export function comboFromEvent(
  event: Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">,
): string | null {
  if (/^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/.test(event.code) || !event.code) return null;
  const mods = [
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.shiftKey && "shift",
    event.metaKey && "super",
  ].filter((m): m is string => typeof m === "string");
  return [...mods, event.code].join("+");
}

const KEY_NAMES: Record<string, string> = {
  ArrowRight: "→",
  ArrowLeft: "←",
  ArrowUp: "↑",
  ArrowDown: "↓",
  BracketRight: "]",
  BracketLeft: "[",
  Minus: "-",
  Equal: "=",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Backslash: "\\",
  Comma: ",",
  Period: ".",
  Slash: "/",
  PageUp: "Page Up",
  PageDown: "Page Down",
};
const MOD_NAMES: Record<string, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  super: "Win",
};

/** How a combo reads: "Ctrl+Alt+L", "Ctrl+Alt+→". */
export function comboLabel(combo: string | null): string {
  if (!combo) return "Off";
  const parts = combo.split("+");
  const key = parts.pop() ?? "";
  const name =
    KEY_NAMES[key] ??
    key
      .replace(/^Key/, "")
      .replace(/^Digit/, "")
      .replace(/^Numpad/, "Num ");
  return [...parts.map((p) => MOD_NAMES[p] ?? p), name].join("+");
}

/** Actions whose keys an earlier action already uses. */
export function duplicateActions(hotkeys: Hotkeys): Set<HotkeyAction> {
  const seen = new Set<string>();
  const duplicates = new Set<HotkeyAction>();
  for (const action of HOTKEY_ACTIONS) {
    const combo = hotkeys[action];
    if (!combo) continue;
    const key = combo.split("+").sort().join("+");
    if (seen.has(key)) duplicates.add(action);
    seen.add(key);
  }
  return duplicates;
}

/** Valid hotkeys from anything: off stays off, anything broken gets its default. */
export function sanitizeHotkeys(raw: unknown): Hotkeys {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_HOTKEYS };
  for (const action of HOTKEY_ACTIONS) {
    const value = input[action];
    if (value === null) out[action] = null;
    else if (isValidCombo(value)) out[action] = value;
  }
  return out;
}
