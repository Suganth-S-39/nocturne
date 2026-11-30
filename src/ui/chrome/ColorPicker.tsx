// The in-app colour picker (PROMPT.md §11.3): a saturation/brightness
// square, hue and opacity sliders, a hex box and your recent colours. It
// opens inside the Colors panel, so there's no separate system window.
import { useRef, useState } from "react";
import { hexToHsva, hsvaToHex, parseHexInput, type Hsva } from "../../theme/colorPicker";

export function ColorPicker({
  value,
  recent,
  onChange,
  onDone,
}: {
  value: string;
  recent: string[];
  onChange: (hex: string) => void;
  onDone: () => void;
}) {
  const [hsva, setHsva] = useState<Hsva>(() => hexToHsva(value));
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const squareRef = useRef<HTMLDivElement>(null);

  // Follow outside changes (e.g. Reset) without fighting a drag in progress,
  // whose own changes come back as `value` and already match.
  if (value !== seen) {
    setSeen(value);
    if (value.toUpperCase() !== hsvaToHex(hsva)) {
      setHsva(hexToHsva(value));
      setText(value);
    }
  }

  const commit = (next: Hsva) => {
    setHsva(next);
    const hex = hsvaToHex(next);
    setText(hex);
    onChange(hex);
  };

  const pickFromSquare = (event: React.PointerEvent) => {
    const box = squareRef.current?.getBoundingClientRect();
    if (!box) return;
    const s = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const v = 1 - Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
    commit({ ...hsva, s, v });
  };

  const opaque = hsvaToHex({ ...hsva, a: 1 });

  return (
    <div className="picker" style={{ "--hue": hsva.h, "--opaque": opaque } as React.CSSProperties}>
      <div
        ref={squareRef}
        className="picker__square"
        role="slider"
        aria-label="Saturation and brightness"
        aria-valuetext={`${Math.round(hsva.s * 100)}% saturation, ${Math.round(hsva.v * 100)}% brightness`}
        tabIndex={0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pickFromSquare(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) pickFromSquare(event);
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 0.1 : 0.02;
          const moves: Record<string, Partial<Hsva>> = {
            ArrowLeft: { s: Math.max(0, hsva.s - step) },
            ArrowRight: { s: Math.min(1, hsva.s + step) },
            ArrowUp: { v: Math.min(1, hsva.v + step) },
            ArrowDown: { v: Math.max(0, hsva.v - step) },
          };
          const move = moves[event.key];
          if (move) {
            event.preventDefault();
            commit({ ...hsva, ...move });
          }
        }}
      >
        <span
          className="picker__knob"
          style={{ left: `${hsva.s * 100}%`, top: `${(1 - hsva.v) * 100}%` }}
        />
      </div>
      <input
        type="range"
        className="picker__hue"
        aria-label="Hue"
        min={0}
        max={360}
        step={1}
        value={Math.round(hsva.h)}
        onChange={(event) => commit({ ...hsva, h: Number(event.target.value) })}
      />
      <input
        type="range"
        className="picker__alpha"
        aria-label="Opacity"
        min={0}
        max={1}
        step={0.01}
        value={hsva.a}
        onChange={(event) => commit({ ...hsva, a: Number(event.target.value) })}
      />
      <div className="picker__row">
        <input
          className="picker__hex"
          aria-label="Hex color"
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            const parsed = parseHexInput(text);
            if (parsed) commit(hexToHsva(parsed));
            else setText(hsvaToHex(hsva));
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <button type="button" className="pill-button" onClick={onDone}>
          Done
        </button>
      </div>
      {recent.length > 0 && (
        <div className="picker__recent" aria-label="Recent colors">
          {recent.map((color) => (
            <button
              key={color}
              type="button"
              className="swatch swatch--small"
              aria-label={color}
              style={{ "--swatch": color } as React.CSSProperties}
              onClick={() => commit(hexToHsva(color))}
            />
          ))}
        </div>
      )}
    </div>
  );
}
