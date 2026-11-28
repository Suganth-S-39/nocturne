// The stage: the animated background and the lyric scene, run by the
// director. This component feeds the director what to show, from the live
// player or, while it's open, the simulator (dev builds), and adds two small
// captions: a hint while nothing plays, and a tag when the lyrics have no
// timing of their own.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Director, livePosition } from "../engine/director";
import { useLyricsState, lyricsStore } from "../lyrics/lyricsStore";
import { mediaStore, useMediaState } from "../media/mediaStore";
import type { StyleId } from "../scenes/ids";
import { isPaused, liveContent } from "../stage/content";
import { stageOverride } from "../stage/override";
import "./Stage.css";

/** The live style until the style picker arrives (Phase 4). */
const LIVE_STYLE: StyleId = "driftWall";

export function Stage() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fontFamily = lyricFontStack();
    const director = new Director(host, LIVE_STYLE, {
      fontFamily,
      sizeScale: 1,
      reducedMotion: motion.matches,
    });
    // Re-applies everything on any change; the director ignores repeats.
    let lastPosition: number | null = null;
    const apply = () => {
      const reducedMotion = motion.matches;
      const override = stageOverride.get();
      if (override) {
        director.setStyle(override.style);
        director.setContent(override.content);
        director.setPaused(override.paused);
        director.setPositionSource(override.position);
        director.setOptions({ fontFamily, sizeScale: override.sizeScale, reducedMotion });
        director.wake(); // a seek in the simulator while paused
        return;
      }
      const { track, playback } = mediaStore.getState();
      const { payload, doc } = lyricsStore.getState();
      director.setStyle(LIVE_STYLE);
      director.setContent(liveContent(track, payload, doc));
      director.setPaused(isPaused(track, playback));
      director.setPositionSource(livePosition);
      director.setOptions({ fontFamily, sizeScale: 1, reducedMotion });
      // A seek while paused moves the words: let the sleeping director draw it.
      const position = playback?.positionMs ?? null;
      if (position !== lastPosition) {
        lastPosition = position;
        director.wake();
      }
    };
    apply();
    const stops = [
      mediaStore.subscribe(apply),
      lyricsStore.subscribe(apply),
      stageOverride.subscribe(apply),
    ];
    motion.addEventListener("change", apply);
    return () => {
      for (const stop of stops) stop();
      motion.removeEventListener("change", apply);
      director.destroy();
    };
  }, []);

  const { track } = useMediaState();
  const { doc } = useLyricsState();
  const override = useSyncExternalStore(stageOverride.subscribe, stageOverride.get);
  const shown = override
    ? override.content.kind === "lyrics"
      ? override.content.doc
      : null
    : doc?.trackKey === track?.trackKey
      ? doc
      : null;

  return (
    <main className="stage">
      <div className="stage__host" ref={hostRef} />
      {!override && !track && (
        <p className="stage__hint">
          Nothing playing. Start a song in Spotify or the YouTube Music app.
        </p>
      )}
      {shown && !shown.synced && <p className="stage__tag">Unsynced lyrics: timing is estimated</p>}
    </main>
  );
}

/** The lyric font stack from the CSS variables (scenes need a plain value). */
function lyricFontStack(): string {
  const root = getComputedStyle(document.documentElement);
  const parts = ["--font-display", "--font-script-fallback"]
    .map((name) => root.getPropertyValue(name).trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "sans-serif";
}
