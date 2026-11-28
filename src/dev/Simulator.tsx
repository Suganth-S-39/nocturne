// Simulator panel (dev builds, Ctrl+Shift+D; PROMPT.md §13): pick a test file
// and a style, play / pause / scrub / change speed, switch between the file's
// own word timing and estimated timing, try the text size, and jump to the
// states every style must handle (intro, break, unsynced, no lyrics, paused).
// Closing it hands the stage back to the live player. The time readout and
// the scrubber follow the frame loop directly, without re-rendering.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { onFrame } from "../engine/frameLoop";
import { STYLE_IDS, STYLE_NAMES, type StyleId } from "../scenes/ids";
import { BUILT_STYLES } from "../scenes/registry";
import { FIXTURES, simulator, type SimMode } from "./simulatorStore";
import "./Simulator.css";

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export default function Simulator() {
  const state = useSyncExternalStore(simulator.subscribe, simulator.getState);
  const timeRef = useRef<HTMLSpanElement>(null);
  const scrubRef = useRef<HTMLInputElement>(null);
  const scrubbing = useRef(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.code === "KeyD") {
        event.preventDefault();
        simulator.toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!state.open) return;
    return onFrame(({ now }) => {
      const position = simulator.positionAt(now);
      if (timeRef.current) timeRef.current.textContent = formatTime(position);
      if (scrubRef.current && !scrubbing.current) {
        scrubRef.current.value = String(Math.round(position));
      }
    });
  }, [state.open]);

  if (!state.open) return null;
  const fixture = simulator.fixture();
  const duration = simulator.duration();
  const gap = simulator.firstGap();
  const hasWordTags = fixture?.lines.some((line) => (line.words?.length ?? 0) > 0) ?? false;
  const toggleMode = (mode: SimMode) => simulator.setMode(state.mode === mode ? "lyrics" : mode);

  return (
    <section className="sim" aria-label="Simulator">
      <header className="sim__head">
        <span>Simulator</span>
        <span className="sim__dim">Ctrl+Shift+D</span>
        <button type="button" className="sim__close" onClick={() => simulator.toggle()}>
          ✕
        </button>
      </header>

      <div className="sim__row">
        <select
          aria-label="Test file"
          value={state.fixture}
          onChange={(event) => simulator.setFixture(event.target.value)}
        >
          {FIXTURES.map((f) => (
            <option key={f.name} value={f.name}>
              {f.title ?? f.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Style"
          value={state.style}
          onChange={(event) => simulator.setStyle(event.target.value as StyleId)}
        >
          {STYLE_IDS.map((id) => (
            <option key={id} value={id}>
              {STYLE_NAMES[id]}
              {BUILT_STYLES.has(id) ? "" : " (stand-in)"}
            </option>
          ))}
        </select>
      </div>

      <div className="sim__row">
        <button
          type="button"
          className="sim__play"
          onClick={() => simulator.setPlaying(!state.playing)}
          title={state.playing ? "Pause" : "Play"}
        >
          {state.playing ? "❚❚" : "▶"}
        </button>
        <input
          ref={scrubRef}
          className="sim__scrub"
          type="range"
          aria-label="Position"
          min={0}
          max={duration}
          step={10}
          defaultValue={0}
          onPointerDown={() => (scrubbing.current = true)}
          onPointerUp={() => (scrubbing.current = false)}
          onInput={(event) => simulator.seek(Number(event.currentTarget.value))}
        />
        <span className="sim__time">
          <span ref={timeRef}>0:00.0</span>
          <span className="sim__dim"> / {formatTime(duration)}</span>
        </span>
      </div>

      <div className="sim__row">
        <label className="sim__field">
          Speed
          <select
            value={state.rate}
            onChange={(event) => simulator.setRate(Number(event.target.value))}
          >
            {RATES.map((rate) => (
              <option key={rate} value={rate}>
                {rate}×
              </option>
            ))}
          </select>
        </label>
        <label className="sim__field" title="Use the file's word tags, or estimate word timing">
          <input
            type="checkbox"
            checked={state.timing === "file" && hasWordTags}
            disabled={!hasWordTags}
            onChange={(event) => simulator.setTiming(event.target.checked ? "file" : "estimated")}
          />
          Exact words
        </label>
        <label className="sim__field">
          Size
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.05}
            value={state.sizeScale}
            onChange={(event) => simulator.setSizeScale(Number(event.target.value))}
          />
          <span className="sim__dim">{Math.round(state.sizeScale * 100)}%</span>
        </label>
      </div>

      <div className="sim__row sim__states">
        <button type="button" onClick={() => simulator.seek(0)}>
          Intro
        </button>
        <button
          type="button"
          disabled={!gap}
          onClick={() => gap && simulator.seek(gap.start + 1_800)}
          title={gap ? "Jump into the first long break" : "This file has no long break"}
        >
          Break
        </button>
        <button
          type="button"
          aria-pressed={state.mode === "unsynced"}
          onClick={() => toggleMode("unsynced")}
        >
          Unsynced
        </button>
        <button
          type="button"
          aria-pressed={state.mode === "noLyrics"}
          onClick={() => toggleMode("noLyrics")}
        >
          No lyrics
        </button>
        <button
          type="button"
          aria-pressed={!state.playing}
          onClick={() => simulator.setPlaying(!state.playing)}
        >
          Paused
        </button>
      </div>
    </section>
  );
}

/** 83 456 → "1:23.4". */
function formatTime(ms: number): string {
  const total = Math.max(0, ms);
  const minutes = Math.floor(total / 60_000);
  const seconds = (total % 60_000) / 1000;
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}
