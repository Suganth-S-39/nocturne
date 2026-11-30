// One card in the gallery's grid: a small, real render of the style on its own
// palette, laid out like a full window and scaled down to the card. It shows a
// still moment of the demo and plays while the pointer is over it. The scenes
// themselves are built ahead of time and kept (cardScenes.ts); a card only
// borrows its scene. Cards take theirs once the gallery's opening slide is
// over, one per frame: drawing ten scenes during the slide made it stutter.
import { memo, useEffect, useRef } from "react";
import { STYLE_IDS, STYLE_NAMES, type StyleId } from "../../scenes/ids";
import { STYLE_INFO } from "../../scenes/info";
import { BUILT_STYLES } from "../../scenes/registry";
import { useSettings } from "../../settings/settingsStore";
import { PALETTES, previewGradientCss } from "../../theme/palettes";
import { SCENE_WIDTH, cardScene, releaseCardScene, type CardScene } from "./cardScenes";

/** How long the pointer rests on a card before it starts playing. */
const HOVER_INTENT_MS = 120;
/** The gallery's opening slide (App.css, 350 ms) and a little more. */
const AFTER_OPENING_MS = 380;

export const StyleCard = memo(function StyleCard({
  id,
  inUse,
  previewed,
  onSelect,
}: {
  id: StyleId;
  inUse: boolean;
  previewed: boolean;
  onSelect: (id: StyleId) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  /** Whether this card has had its scene since the gallery opened. */
  const shown = useRef(false);
  const { font, colors, iconStyle } = useSettings();
  const { text, highlight, secondary } = colors;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let card: CardScene | null = null;
    let fit: ResizeObserver | null = null;
    // A card plays once the pointer rests on it, not as it crosses the grid.
    let intent = 0;
    const play = () => {
      window.clearTimeout(intent);
      intent = window.setTimeout(() => card?.play(), HOVER_INTENT_MS);
    };
    const still = () => {
      window.clearTimeout(intent);
      card?.still();
    };
    // The gradient shows at once; the scene arrives after the opening slide
    // (only the first time: a new look swaps it straight away), a frame per
    // card.
    let wait = STYLE_IDS.indexOf(id);
    let frame = 0;
    const attach = () => {
      if (wait-- > 0) {
        frame = requestAnimationFrame(attach);
        return;
      }
      const scene = cardScene(id);
      card = scene;
      shown.current = true;
      host.prepend(scene.el);
      fit = new ResizeObserver(([entry]) => {
        scene.el.style.transform = `scale(${entry.contentRect.width / SCENE_WIDTH})`;
      });
      fit.observe(host);
      host.addEventListener("pointerenter", play);
      host.addEventListener("pointerleave", still);
    };
    const start = window.setTimeout(
      () => (frame = requestAnimationFrame(attach)),
      shown.current ? 0 : AFTER_OPENING_MS,
    );
    return () => {
      window.clearTimeout(start);
      cancelAnimationFrame(frame);
      window.clearTimeout(intent);
      fit?.disconnect();
      host.removeEventListener("pointerenter", play);
      host.removeEventListener("pointerleave", still);
      if (card) releaseCardScene(id);
    };
  }, [id, font, text, highlight, secondary, iconStyle]);

  return (
    <button
      type="button"
      className={`card${inUse ? " is-in-use" : ""}${previewed ? " is-previewed" : ""}`}
      onClick={() => onSelect(id)}
      aria-label={`${STYLE_NAMES[id]}, ${STYLE_INFO[id].category}${inUse ? ", in use" : ""}`}
    >
      <div
        className="card__art"
        ref={hostRef}
        style={{ background: previewGradientCss(PALETTES[id]) }}
      >
        <span className="card__grain" />
        {inUse && <span className="card__chip">In use</span>}
        {!BUILT_STYLES.has(id) && <span className="card__chip card__chip--muted">Coming soon</span>}
      </div>
      <span className="card__name">{STYLE_NAMES[id]}</span>
      <span className="card__category">{STYLE_INFO[id].category}</span>
    </button>
  );
});
