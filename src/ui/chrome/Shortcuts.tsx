// The Shortcuts list in the Screen panel (PROMPT.md §11.5): each global
// hotkey with its keys. Click one and press the new keys (Esc cancels,
// Backspace turns it off). Keys another action uses, or that another app
// already holds (Windows' answer), are pointed out.
import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { settingsStore, useSettings } from "../../settings/settingsStore";
import { shellBridge, useShell } from "../../shell/bridge";
import {
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  HOTKEY_LABELS,
  comboFromEvent,
  comboLabel,
  duplicateActions,
  isValidCombo,
  type HotkeyAction,
} from "../../shell/hotkeys";

export function Shortcuts() {
  const { hotkeys } = useSettings();
  const { hotkeyProblems } = useShell();
  const [recording, setRecording] = useState<HotkeyAction | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const duplicates = duplicateActions(hotkeys);
  const changed = HOTKEY_ACTIONS.some((a) => hotkeys[a] !== DEFAULT_HOTKEYS[a]);

  const start = (action: HotkeyAction) => {
    shellBridge.pauseHotkeys();
    setRecording(action);
    setHint(null);
  };
  const stop = () => {
    setRecording(null);
    setHint(null);
    shellBridge.resumeHotkeys();
  };
  const save = (action: HotkeyAction, keys: string | null) => {
    settingsStore.update({ hotkeys: { ...settingsStore.getState().hotkeys, [action]: keys } });
    stop();
  };
  const onKeyDown = (action: HotkeyAction) => (event: ReactKeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const plain = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
    if (plain && event.key === "Escape") return stop();
    if (plain && (event.key === "Backspace" || event.key === "Delete")) return save(action, null);
    const combo = comboFromEvent(event.nativeEvent);
    if (!combo) return; // only modifiers so far
    if (!isValidCombo(combo)) {
      setHint("Use Ctrl, Alt or Win together with a key.");
      return;
    }
    save(action, combo);
  };

  return (
    <div className="shortcuts">
      {HOTKEY_ACTIONS.map((action) => {
        const isRecording = recording === action;
        const problem = duplicates.has(action)
          ? "Another action uses these keys."
          : hotkeyProblems[action];
        return (
          <div key={action} className="shortcuts__row">
            <span className="shortcuts__label">{HOTKEY_LABELS[action]}</span>
            <button
              type="button"
              className={`shortcuts__keys${isRecording ? " is-recording" : ""}${
                problem ? " has-problem" : ""
              }`}
              aria-label={`${HOTKEY_LABELS[action]}: ${comboLabel(hotkeys[action])}. Click to change.`}
              title={problem ?? "Click, then press the new keys"}
              onClick={() => (isRecording ? stop() : start(action))}
              onKeyDown={isRecording ? onKeyDown(action) : undefined}
              onBlur={isRecording ? stop : undefined}
            >
              {isRecording ? "Press keys…" : comboLabel(hotkeys[action])}
            </button>
            {problem && !isRecording && <span className="shortcuts__problem">{problem}</span>}
          </div>
        );
      })}
      <div className="panel-footer">
        <span className="panel-row__note">
          {hint ??
            (recording
              ? "Esc cancels · Backspace turns it off"
              : "Work even while another app is in front")}
        </span>
        <button
          type="button"
          className="pill-button"
          disabled={!changed}
          onClick={() => settingsStore.update({ hotkeys: DEFAULT_HOTKEYS })}
        >
          Defaults
        </button>
      </div>
    </div>
  );
}
