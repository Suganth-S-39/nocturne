// Debug HUD (PROMPT.md §13): what the app knows about playback and lyrics
// right now. Toggle with Ctrl+Shift+H; dev builds show it by default.
// Slow-changing fields render through React when the state changes. The
// position, snapshot age and FPS are written straight into the DOM from the
// shared frame loop, so nothing re-renders 60 times a second.
import { useEffect, useRef, useState } from "react";
import { onFrame } from "../engine/frameLoop";
import { lyricsStore, useLyricsState } from "../lyrics/lyricsStore";
import { mediaStore, useMediaState } from "../media/mediaStore";
import "./DebugHud.css";

const LYRICS_SOURCES = { lrclib: "LRCLIB", cache: "cache", local: "your file" } as const;

export function DebugHud() {
  const { track, playback, sources } = useMediaState();
  const lyrics = useLyricsState();
  const [visible, setVisible] = useState(import.meta.env.DEV);
  const positionRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const ageRef = useRef<HTMLSpanElement>(null);
  const fpsRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.code === "KeyH") {
        event.preventDefault();
        setVisible((shown) => !shown);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const durationMs = track?.durationMs ?? null;
  const lastSnapshotMs = playback?.lastSnapshotUnixMs ?? null;

  useEffect(() => {
    if (!visible) return;
    let frames = 0;
    let windowStart = performance.now();
    return onFrame(({ now, positionMs }) => {
      if (positionRef.current) positionRef.current.textContent = formatMs(positionMs);
      if (barRef.current) {
        const progress = durationMs ? Math.min(1, positionMs / durationMs) : 0;
        barRef.current.style.transform = `scaleX(${progress})`;
      }
      if (ageRef.current) {
        ageRef.current.textContent =
          lastSnapshotMs === null
            ? "none yet"
            : `${((Date.now() - lastSnapshotMs) / 1000).toFixed(1)} s ago`;
      }
      frames += 1;
      if (now - windowStart >= 500) {
        if (fpsRef.current) {
          fpsRef.current.textContent = String(Math.round((frames * 1000) / (now - windowStart)));
        }
        frames = 0;
        windowStart = now;
      }
    });
  }, [visible, durationMs, lastSnapshotMs]);

  if (!visible) return null;

  const active = sources.find((source) => source.isActive);
  const status = !playback
    ? "-"
    : playback.stalled
      ? "stalled"
      : playback.isPlaying
        ? "playing"
        : "paused";
  const details = track
    ? [track.album, durationMs !== null ? formatMs(durationMs) : null, track.category]
        .filter(Boolean)
        .join(" · ")
    : "";
  const current = lyrics.payload?.trackKey === track?.trackKey ? lyrics.payload : null;
  const doc = current && lyrics.doc?.trackKey === current.trackKey ? lyrics.doc : null;
  const lyricsText = doc
    ? [
        LYRICS_SOURCES[doc.source],
        doc.synced ? `synced, ${doc.wordTiming} words` : "unsynced",
        `${doc.lines.filter((l) => l.kind === "lyric").length} lines`,
        current?.lrclibId ? `#${current.lrclibId}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : (current?.status ?? "-");

  return (
    <aside className="hud" aria-label="Debug HUD">
      <header className="hud__head">
        <span>Debug HUD</span>
        <span className="hud__dim">Ctrl+Shift+H</span>
      </header>
      <dl className="hud__rows">
        <dt>source</dt>
        <dd>{active ? `${active.displayName} (${active.kind})` : "none"}</dd>
        <dt>track</dt>
        <dd>{track ? `${track.title} — ${track.artist || "(no artist)"}` : "-"}</dd>
        {track && (
          <>
            <dt />
            <dd className="hud__dim">{details}</dd>
          </>
        )}
        <dt>position</dt>
        <dd>
          <span ref={positionRef}>-</span>
          {durationMs !== null && <span className="hud__dim"> / {formatMs(durationMs)}</span>}
          <div className="hud__bar">
            <div ref={barRef} className="hud__bar-fill" />
          </div>
        </dd>
        <dt>snapshot</dt>
        <dd>
          <span ref={ageRef}>-</span>
        </dd>
        <dt>sync</dt>
        <dd>{playback ? `${playback.quality} · ${status} · x${playback.rate.toFixed(2)}` : "-"}</dd>
        <dt>offset</dt>
        <dd>{doc ? `${doc.offsetMs > 0 ? "+" : ""}${doc.offsetMs} ms` : "-"}</dd>
        <dt>fps</dt>
        <dd>
          <span ref={fpsRef}>-</span>
        </dd>
        <dt>lyrics</dt>
        <dd>{lyricsText}</dd>
      </dl>
      <div className="hud__sources">
        {sources.length === 0 && (
          <p className="hud__dim">Neither Spotify nor the YouTube Music app is running.</p>
        )}
        {sources.map((source) => (
          <div
            key={source.sourceAppId}
            className={`hud__source${source.isActive ? " is-active" : ""}`}
          >
            <span className={`hud__dot is-${source.status}`} aria-hidden="true" />
            <span className="hud__source-name">{source.displayName}</span>
            <span className="hud__dim">{source.status}</span>
            <button
              type="button"
              className="hud__button"
              onClick={() => void mediaStore.pin(source.isPinned ? null : source.sourceAppId)}
            >
              {source.isPinned ? "unpin" : "pin"}
            </button>
          </div>
        ))}
        <button
          type="button"
          className="hud__button"
          onClick={() => {
            void mediaStore.resync();
            void lyricsStore.refetch();
          }}
        >
          resync
        </button>
      </div>
    </aside>
  );
}

/** 83 456 → "1:23.456". */
function formatMs(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const minutes = Math.floor(total / 60_000);
  const seconds = Math.floor(total / 1000) % 60;
  const millis = total % 1000;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}
