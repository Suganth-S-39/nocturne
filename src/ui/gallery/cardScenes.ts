// The gallery's style cards, kept between visits (from your review: make the
// gallery smooth). A card is a real render of its style, and building one
// takes up to ~20 ms (the lens styles set up WebGL): far longer than a frame
// at 144 Hz, so building ten while the gallery opened dropped frames. Now the
// scenes are built once, one per idle moment after startup, and kept in a
// hidden holder; opening the gallery only moves them into their cards. They're
// rebuilt (again when idle) only when your font, colours or icon style change.

import { DEMO_LOOP_MS, demoDoc } from "../../engine/demo";
import { themeFor } from "../../engine/director";
import { onFrame } from "../../engine/frameLoop";
import type { Scene } from "../../engine/scene";
import { STYLE_IDS, type StyleId } from "../../scenes/ids";
import { createScene } from "../../scenes/registry";
import { textTokens, type Settings } from "../../settings/settings";
import { settingsStore } from "../../settings/settingsStore";
import { lyricFontStack } from "../../theme/fonts";
import { PALETTES } from "../../theme/palettes";

/** A card's scene is laid out like a full window, then scaled to the card. */
export const SCENE_WIDTH = 960;
export const SCENE_HEIGHT = 600;
/**
 * Canvas resolution for cards (lens textures, starry skies): a card shows the
 * scene at about a third of its size, so half resolution is still sharper
 * than the screen, with a quarter of the pixels for the GPU to compose.
 */
const CARD_PIXEL_RATIO = 0.5;
/** A moment of the demo with a few words on screen. */
const STILL_MS = 9_400;
const DEMO = demoDoc();
const DEMO_META = { title: "", artist: "", demo: true };
/** After a look change, wait this long before rebuilding in idle time. */
const REWARM_AFTER_MS = 2_000;

export interface CardScene {
  /** The scene's 960×600 element; the card scales it to fit. */
  el: HTMLDivElement;
  /** Plays the demo while the pointer is over the card. */
  play(): void;
  /** Back to the still moment. */
  still(): void;
}

interface Built extends CardScene {
  look: string;
  scene: Scene;
}

const built = new Map<StyleId, Built>();
let holder: HTMLDivElement | null = null;

/** What a card's look depends on. */
function lookOf(settings: Settings): string {
  const { font, colors, iconStyle } = settings;
  return JSON.stringify([font, colors.text, colors.highlight, colors.secondary, iconStyle]);
}

/** Where scenes wait while no card shows them: off screen, never painted. */
function holderEl(): HTMLDivElement {
  if (!holder) {
    holder = document.createElement("div");
    holder.className = "card-holder";
    holder.setAttribute("aria-hidden", "true");
    document.body.append(holder);
  }
  return holder;
}

function build(id: StyleId, settings: Settings): Built {
  const el = document.createElement("div");
  el.className = "card__scene";
  holderEl().append(el);
  const fallback = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-script-fallback")
    .trim();
  const { text, highlight, secondary } = settings.colors;
  const scene = createScene(id);
  scene.mount(el, {
    fontFamily: lyricFontStack(settings.font, fallback),
    sizeScale: 1,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    iconStyle: settings.iconStyle,
    theme: themeFor(PALETTES[id], textTokens({ text, highlight, secondary })),
  });
  scene.resize(SCENE_WIDTH, SCENE_HEIGHT, CARD_PIXEL_RATIO);
  scene.setLyrics(DEMO, DEMO_META);
  scene.update(STILL_MS, 0);

  let stop: (() => void) | null = null;
  return {
    look: lookOf(settings),
    el,
    scene,
    play() {
      if (stop) return;
      const started = performance.now();
      let last = started;
      stop = onFrame(({ now }) => {
        scene.update((STILL_MS + now - started) % DEMO_LOOP_MS, now - last);
        last = now;
      });
    },
    still() {
      if (!stop) return; // already the still moment
      stop();
      stop = null;
      scene.update(STILL_MS, 0);
    },
  };
}

function dispose(card: Built): void {
  card.still();
  card.scene.unmount();
  card.el.remove();
}

/** The scene for a card, with your current look (built now only if it must be). */
export function cardScene(id: StyleId): CardScene {
  const settings = settingsStore.getState();
  const look = lookOf(settings);
  const existing = built.get(id);
  if (existing?.look === look) return existing;
  if (existing) dispose(existing);
  const card = build(id, settings);
  built.set(id, card);
  return card;
}

/**
 * A card closed: its scene goes back to the holder, kept for next time. The
 * move waits for an idle moment, not the frame the gallery closes in (and is
 * skipped if a card has taken the scene again by then).
 */
export function releaseCardScene(id: StyleId): void {
  const card = built.get(id);
  if (!card) return;
  card.still();
  runWhenIdle(() => {
    if (!card.el.isConnected && built.get(id) === card) holderEl().append(card.el);
  });
}

/** In an idle moment (WebView2 always has requestIdleCallback), or within 1.5 s. */
function runWhenIdle(task: () => void): void {
  window.requestIdleCallback(task, { timeout: 1_500 });
}

/** Builds any missing or out-of-date cards, one per idle moment. */
function warm(): void {
  const queue = [...STYLE_IDS];
  const next = () => {
    const id = queue.shift();
    if (!id) return;
    cardScene(id);
    runWhenIdle(next);
  };
  runWhenIdle(next);
}

/** Call once (main window): warms the cards now and after each look change. */
export function prewarmCardScenes(): void {
  warm();
  let look = lookOf(settingsStore.getState());
  let timer = 0;
  settingsStore.subscribe(() => {
    const next = lookOf(settingsStore.getState());
    if (next === look) return;
    look = next;
    window.clearTimeout(timer);
    timer = window.setTimeout(warm, REWARM_AFTER_MS);
  });
}
