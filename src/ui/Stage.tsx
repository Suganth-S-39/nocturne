// The stage: the animated background and the lyric scene, run by the
// director. This component feeds the director what to show (the live player,
// or the simulator while it's open in dev builds) and how (your style, size,
// font and colours; in the gallery, the previewed style). It adds two small
// captions: a hint while nothing plays, and a tag when the lyrics have no
// timing of their own.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { backgroundLibrary, backgroundUrl } from "../backgrounds/library";
import { DEFAULT_LOOK } from "../engine/background/Background";
import { Director, livePosition } from "../engine/director";
import { setMatchDisplay } from "../engine/frameLoop";
import { useLyricsState, lyricsStore } from "../lyrics/lyricsStore";
import { mediaStore, useMediaState } from "../media/mediaStore";
import { textTokens } from "../settings/settings";
import { settingsStore } from "../settings/settingsStore";
import { isPaused, liveContent } from "../stage/content";
import { stageOverride } from "../stage/override";
import { albumTheme } from "../theme/album";
import { ensureFontLoaded, FONTS, lyricFontStack, type FontId } from "../theme/fonts";
import { uiStore } from "./uiStore";
import "./Stage.css";

/** The gallery's hero fades to black at the bottom, into the style grid. */
const GALLERY_BOTTOM_FADE = 0.95;

/** `floating`: in the floating window, where Clear means no background at all. */
export function Stage({ floating = false }: { floating?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const scriptFallback = getComputedStyle(document.documentElement)
      .getPropertyValue("--font-script-fallback")
      .trim();
    // Bundled fonts must load before scenes measure text with them.
    const readyFonts = new Set<FontId>(
      Object.entries(FONTS)
        .filter(([, info]) => !info.bundled)
        .map(([id]) => id as FontId),
    );
    let font: FontId = readyFonts.has(settingsStore.getState().font)
      ? settingsStore.getState().font
      : "segoe";

    const initial = settingsStore.getState();
    const director = new Director(host, initial.style, {
      fontFamily: lyricFontStack(font, scriptFallback),
      sizeScale: initial.sizeScale,
      reducedMotion: motion.matches,
      iconStyle: initial.iconStyle,
    });

    // Re-applies everything on any change; the director ignores repeats.
    let lastPosition: number | null = null;
    const apply = () => {
      const settings = settingsStore.getState();
      const ui = uiStore.getState();
      const reducedMotion = motion.matches;
      if (settings.font !== font) {
        if (readyFonts.has(settings.font)) {
          font = settings.font;
        } else {
          const wanted = settings.font;
          void ensureFontLoaded(wanted).then(() => {
            readyFonts.add(wanted);
            apply();
          });
        }
      }
      const fontFamily = lyricFontStack(font, scriptFallback);
      const gallery = ui.view === "gallery";
      // Scrolled down to the style cards: the preview isn't seen, so it rests.
      director.setOffscreen(gallery && !ui.heroVisible);
      setMatchDisplay(settings.matchDisplay);
      director.setBackgroundVisible(!(floating && settings.background === "transparent"));
      // Album colors: the cover's palette for every style, and its lyric
      // colour instead of yours (Dusk until a cover arrives).
      const cover = mediaStore.getState().album;
      const album = settings.albumColors ? albumTheme(cover) : null;
      director.setPaletteOverride(album?.palette ?? null);
      director.setTextTokens(album?.text ?? textTokens(settings.colors));
      // The "Album art" background (the gradient until a cover arrives).
      director.setArtBackground(
        settings.background === "albumBlur" && cover?.artDataUrl
          ? { url: cover.artDataUrl, dim: cover.artDim }
          : null,
      );
      // "Your own" background, once one is chosen (the gradient until then).
      const own =
        settings.background === "custom" ? backgroundLibrary.find(settings.customBackground) : null;
      director.setCustomBackground(
        own ? { url: backgroundUrl(own.name), video: own.kind === "video" } : null,
        settings.customDim,
      );
      director.setLook({ bottomFade: gallery ? GALLERY_BOTTOM_FADE : DEFAULT_LOOK.bottomFade });

      const override = stageOverride.get();
      if (override) {
        director.setStyle(override.style);
        director.setContent(override.content);
        director.setPaused(override.paused);
        director.setPositionSource(override.position);
        director.setOptions({
          fontFamily,
          sizeScale: override.sizeScale,
          reducedMotion,
          iconStyle: settings.iconStyle,
        });
        director.wake(); // a seek in the simulator while paused
        return;
      }
      const { track, playback } = mediaStore.getState();
      const { payload, doc } = lyricsStore.getState();
      director.setStyle(gallery ? ui.galleryStyle : settings.style);
      director.setContent(liveContent(track, payload, doc));
      director.setPaused(isPaused(track, playback));
      director.setPositionSource(livePosition);
      director.setOptions({
        fontFamily,
        sizeScale: settings.sizeScale,
        reducedMotion,
        iconStyle: settings.iconStyle,
      });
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
      settingsStore.subscribe(apply),
      uiStore.subscribe(apply),
      backgroundLibrary.subscribe(apply),
    ];
    director.onCustomError = () =>
      lyricsStore.showNotice(
        "This background can't be shown here. Videos play as MP4 (H.264) or WebM; pictures as JPG, PNG, WebP, GIF or AVIF.",
        true,
      );
    motion.addEventListener("change", apply);
    return () => {
      for (const stop of stops) stop();
      motion.removeEventListener("change", apply);
      director.destroy();
    };
  }, [floating]);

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
