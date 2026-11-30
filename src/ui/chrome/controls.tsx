// Shared controls for the panels: a switch, a labelled row and a segmented
// choice. Styled in chrome.css; keyboard and screen-reader friendly.
import type { ReactNode } from "react";

export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch${checked ? " is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch__knob" />
    </button>
  );
}

/** A panel row: label (and a quieter note below it) on the left, a control on the right. */
export function Row({
  label,
  note,
  children,
  disabled = false,
}: {
  label: string;
  note?: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className={`panel-row${disabled ? " is-disabled" : ""}`}>
      <div className="panel-row__text">
        <span className="panel-row__label">{label}</span>
        {note && <span className="panel-row__note">{note}</span>}
      </div>
      {children}
    </div>
  );
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
  /** Why it's unavailable (shown as a tooltip). */
  hint?: string;
}

export function Segmented<T extends string>({
  value,
  choices,
  onChange,
  label,
}: {
  value: T;
  choices: Choice<T>[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          role="radio"
          aria-checked={choice.value === value}
          disabled={choice.disabled}
          title={choice.hint}
          className={`segmented__option${choice.value === value ? " is-active" : ""}`}
          onClick={() => onChange(choice.value)}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}
