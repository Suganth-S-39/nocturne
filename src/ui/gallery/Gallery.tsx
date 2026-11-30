// The gallery (PROMPT.md §11.2; press G or scroll down on the stage). The top
// of the window becomes a live preview of one style, playing your song or the
// demo, with its name, a line about it, "Use style" and arrows / dots to
// move between styles. Below: every style as a card. Esc, G or scrolling up
// past the top goes back to the stage.
import { useCallback, useEffect, useRef } from "react";
import { STYLE_IDS, STYLE_NAMES, type StyleId } from "../../scenes/ids";
import { STYLE_INFO } from "../../scenes/info";
import { BUILT_STYLES } from "../../scenes/registry";
import { settingsStore, useSettings } from "../../settings/settingsStore";
import { ChevronIcon, PopOutIcon } from "../chrome/icons";
import { uiStore, useUiValue } from "../uiStore";
import { StyleCard } from "./StyleCard";
import "./Gallery.css";

/** How much of the preview must show for it to keep playing. */
const HERO_SEEN = 0.15;
/** Scrolling counts as over once the gallery has been still this long. */
const SCROLL_SETTLE_MS = 150;

function step(style: StyleId, by: number): StyleId {
  const index = STYLE_IDS.indexOf(style);
  return STYLE_IDS[(index + by + STYLE_IDS.length) % STYLE_IDS.length];
}

/** Makes `style` the one the stage uses (built styles only). */
function applyStyle(style: StyleId): void {
  if (BUILT_STYLES.has(style)) settingsStore.update({ style });
}

export function Gallery() {
  const view = useUiValue((s) => s.view);
  const galleryStyle = useUiValue((s) => s.galleryStyle);
  const { style: inUse } = useSettings();
  const scrollRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const pull = useRef(0);
  // A style picked from the grid switches in once the glide back up has
  // arrived: building the new scene is the heaviest moment of a switch, so
  // it doesn't share frames with the glide, and you see the change happen.
  const pendingStyle = useRef<StyleId | null>(null);
  // The same function every render, so the cards skip re-rendering.
  const select = useCallback((id: StyleId) => {
    const gallery = scrollRef.current;
    if (!gallery || gallery.scrollTop <= 0) {
      uiStore.set({ galleryStyle: id });
      return;
    }
    pendingStyle.current = id;
    gallery.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  // While the preview is scrolled out of sight, the stage stops drawing it.
  // Its last sliver at the bottom is the fade to black, so under 15 % of it
  // showing counts as out of sight.
  useEffect(() => {
    const hero = heroRef.current;
    if (view !== "gallery" || !hero) return;
    const watch = new IntersectionObserver(
      ([entry]) => uiStore.set({ heroVisible: entry.intersectionRatio >= HERO_SEEN }),
      { root: scrollRef.current, threshold: [0, HERO_SEEN, 0.5] },
    );
    watch.observe(hero);
    return () => {
      watch.disconnect();
      uiStore.set({ heroVisible: true });
    };
  }, [view]);

  // While you scroll, the cards passing under the pointer ignore it
  // (Gallery.css): none lifts, becomes a GPU layer or starts playing in
  // passing. When the scrolling settles, a style picked from the grid
  // switches in.
  useEffect(() => {
    const gallery = scrollRef.current;
    if (view !== "gallery" || !gallery) return;
    let timer = 0;
    const settle = () => {
      timer = 0;
      delete gallery.dataset.scrolling;
      const pending = pendingStyle.current;
      if (pending) {
        pendingStyle.current = null;
        uiStore.set({ galleryStyle: pending });
      }
    };
    const onScroll = () => {
      if (timer) window.clearTimeout(timer);
      else gallery.dataset.scrolling = "";
      timer = window.setTimeout(settle, SCROLL_SETTLE_MS);
    };
    gallery.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      gallery.removeEventListener("scroll", onScroll);
      window.clearTimeout(timer);
      settle();
    };
  }, [view]);

  useEffect(() => {
    if (view !== "gallery") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || uiStore.getState().panel) return;
      const current = uiStore.getState().galleryStyle;
      if (event.key === "ArrowLeft") uiStore.set({ galleryStyle: step(current, -1) });
      else if (event.key === "ArrowRight") uiStore.set({ galleryStyle: step(current, 1) });
      else if (event.key === "Enter") applyStyle(current);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  if (view !== "gallery") return null;
  const info = STYLE_INFO[galleryStyle];
  const built = BUILT_STYLES.has(galleryStyle);
  const isInUse = galleryStyle === inUse;

  // Scrolling up past the top goes back to the stage.
  const onWheel = (event: React.WheelEvent) => {
    const top = (scrollRef.current?.scrollTop ?? 0) <= 0;
    pull.current = top && event.deltaY < 0 ? pull.current - event.deltaY : 0;
    if (pull.current > 160) {
      pull.current = 0;
      uiStore.set({ view: "stage" });
    }
  };

  return (
    <div className="gallery" ref={scrollRef} onWheel={onWheel}>
      <section className="gallery__hero" aria-label="Style preview" ref={heroRef}>
        <button
          type="button"
          className="gallery__chevron gallery__chevron--left"
          aria-label="Previous style"
          onClick={() => uiStore.set({ galleryStyle: step(galleryStyle, -1) })}
        >
          <ChevronIcon direction="left" />
        </button>
        <button
          type="button"
          className="gallery__chevron gallery__chevron--right"
          aria-label="Next style"
          onClick={() => uiStore.set({ galleryStyle: step(galleryStyle, 1) })}
        >
          <ChevronIcon direction="right" />
        </button>
        <div className="gallery__info">
          <span className="gallery__category">{info.category}</span>
          <h1 className="gallery__name">{STYLE_NAMES[galleryStyle]}</h1>
          <p className="gallery__description">{info.description}</p>
          <div className="gallery__actions">
            <button
              type="button"
              className="pill-button pill-button--primary gallery__use"
              disabled={isInUse || !built}
              onClick={() => applyStyle(galleryStyle)}
            >
              {isInUse ? "In use" : built ? "Use style" : "Coming soon"}
            </button>
            <button
              type="button"
              className="gallery__popout"
              disabled={!built}
              title="Pop out: this style in a floating window over everything"
              aria-label="Pop out into a floating window"
              onClick={() => {
                settingsStore.update({ style: galleryStyle, mode: "overlay" });
                uiStore.set({ view: "stage" });
              }}
            >
              <PopOutIcon />
            </button>
          </div>
        </div>
        <div className="gallery__dots" role="tablist" aria-label="Styles">
          {STYLE_IDS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === galleryStyle}
              aria-label={STYLE_NAMES[id]}
              className={`gallery__dot${id === galleryStyle ? " is-active" : ""}`}
              onClick={() => uiStore.set({ galleryStyle: id })}
            />
          ))}
        </div>
      </section>
      <section className="gallery__all">
        <h2 className="gallery__heading">All styles</h2>
        <div className="gallery__grid">
          {STYLE_IDS.map((id) => (
            <StyleCard
              key={id}
              id={id}
              inUse={id === inUse}
              previewed={id === galleryStyle}
              onSelect={select}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
