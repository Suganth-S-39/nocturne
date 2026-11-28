// The director (PROMPT.md §8): runs the stage. Every frame it works out the
// lyrics time, hands it to the scene and lets the background redraw when
// due. It owns the scene layers (a 400 ms cross-fade when the style
// changes), the background palette (an 800 ms blend), the paused dim, and
// the demo loop shown while nothing plays. What to show comes from outside,
// from live playback or the simulator, through the setters; repeating a
// setter with the same value does nothing, so callers can simply re-apply
// their whole state whenever something changes.
//
// While paused, once the dim and any transition have settled, the director
// stops asking for frames, so a paused app does no work at all. Any change
// wakes it: a setter, a resize, or `wake()` (the stage calls it on every
// player update, which covers seeking while paused).

import { ANTICIPATION_MS } from "../lyrics/timing";
import type { LyricsDoc } from "../lyrics/types";
import type { StyleId } from "../scenes/ids";
import { createScene } from "../scenes/registry";
import {
  DEFAULT_TEXT_TOKENS,
  labelInk,
  PALETTES,
  previewGradientCss,
  type Palette,
} from "../theme/palettes";
import { Background } from "./background/Background";
import { demoDoc, demoTime } from "./demo";
import { easeInOut, progress } from "./easing";
import { onFrame, type Frame } from "./frameLoop";
import type { Scene, SceneOptions, ThemeTokens, TrackMeta } from "./scene";

/** What the stage shows. */
export type StageContent =
  | { kind: "lyrics"; doc: LyricsDoc; meta: TrackMeta }
  | { kind: "message"; meta: TrackMeta }
  | { kind: "demo" }
  | { kind: "blank" };

/** The song position (ms, before the lyrics offset) for a frame. */
export type PositionSource = (frame: Frame) => number;

/** The live player's position, from the playback clock. */
export const livePosition: PositionSource = (frame) => frame.positionMs;

/** Dev builds: the director's own time per frame (reported by dev/perfLog.ts). */
export const directorCost = {
  total: 0,
  count: 0,
  max: 0,
  add(ms: number): void {
    this.total += ms;
    this.count += 1;
    this.max = Math.max(this.max, ms);
  },
  take(): { average: number; max: number } {
    const result = { average: this.count > 0 ? this.total / this.count : 0, max: this.max };
    this.total = 0;
    this.count = 0;
    this.max = 0;
    return result;
  },
};

export const CROSSFADE_MS = 400;
/** Background brightness while paused (the scene dims in CSS). */
const PAUSED_BRIGHTNESS = 0.8;
/** After a change, keep drawing at least this long before sleeping (paused only). */
const WAKE_HOLD_MS = 700;
const DEMO_META: TrackMeta = { title: "", artist: "", demo: true };

interface Layer {
  el: HTMLDivElement;
  scene: Scene;
  /** When its current fade (in, or out once leaving) started. */
  fadeFrom: number;
  /** Opacity when that fade started: a layer can leave halfway through arriving. */
  startOpacity: number;
  leaving: boolean;
  opacity: number;
}

export class Director {
  private readonly scenesEl: HTMLDivElement;
  private readonly background: Background;
  private readonly resizeObserver: ResizeObserver;
  /** Unsubscribes from the frame loop; null while asleep. */
  private stopFrames: (() => void) | null = null;
  private awakeUntil = 0;
  private layers: Layer[] = [];
  private style: StyleId;
  private palette: Palette;
  private options: SceneOptions;
  private content: StageContent = { kind: "blank" };
  private readonly demo = demoDoc();
  private demoEpoch = 0;
  private position: PositionSource = livePosition;
  private paused = false;
  private lastNow: number | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;

  constructor(
    private readonly host: HTMLElement,
    style: StyleId,
    options: SceneOptions,
  ) {
    this.style = style;
    this.palette = PALETTES[style];
    this.options = options;
    // The CSS gradient shows before the first WebGL frame and if WebGL fails.
    host.style.background = previewGradientCss(this.palette);
    this.background = new Background(this.palette);
    this.background.setFrozen(options.reducedMotion);
    this.scenesEl = document.createElement("div");
    this.scenesEl.className = "stage__scenes";
    host.append(this.background.canvas, this.scenesEl);
    this.layers.push(this.createLayer(style, -Infinity));
    this.resizeObserver = new ResizeObserver(this.onResize);
    try {
      this.resizeObserver.observe(host, { box: "device-pixel-content-box" });
    } catch {
      this.resizeObserver.observe(host);
    }
    this.wake();
  }

  /** Makes sure frames run for a while (they always do unless paused). */
  wake(): void {
    this.awakeUntil = Math.max(this.awakeUntil, performance.now() + WAKE_HOLD_MS);
    if (this.stopFrames) return;
    this.lastNow = null;
    this.stopFrames = onFrame(this.tick);
  }

  /** Switches style: the scenes cross-fade and the palette blends. */
  setStyle(style: StyleId): void {
    if (style === this.style) return;
    this.style = style;
    const now = performance.now();
    for (const layer of this.layers) {
      if (layer.leaving) continue;
      layer.leaving = true;
      layer.startOpacity = layer.opacity;
      layer.fadeFrom = now;
    }
    this.layers.push(this.createLayer(style, now));
    this.setPalette(PALETTES[style], now);
    this.wake();
  }

  setContent(content: StageContent): void {
    const previous = this.content;
    if (content === previous) return;
    this.content = content;
    if (content.kind === "demo" && previous.kind !== "demo") this.demoEpoch = performance.now();
    if (sameShow(previous, content)) {
      // A new offset arrives as a new doc with the same lines: no rebuild,
      // but the words move.
      if (offsetOf(previous) !== offsetOf(content)) this.wake();
      return;
    }
    this.wake();
    for (const layer of this.layers) this.feed(layer.scene);
  }

  setPositionSource(position: PositionSource): void {
    if (position === this.position) return;
    this.position = position;
    this.wake();
  }

  /** Paused: the scene freezes and dims, the grain holds still. */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.wake();
    this.scenesEl.classList.toggle("is-paused", paused);
    for (const layer of this.layers) layer.scene.setPaused(paused);
    this.background.setBrightness(paused ? PAUSED_BRIGHTNESS : 1, performance.now());
    this.background.setFrozen(paused || this.options.reducedMotion);
  }

  setOptions(options: SceneOptions): void {
    const current = this.options;
    if (
      options.fontFamily === current.fontFamily &&
      options.sizeScale === current.sizeScale &&
      options.reducedMotion === current.reducedMotion
    ) {
      return;
    }
    this.options = options;
    for (const layer of this.layers) layer.scene.setOptions(options);
    this.background.setFrozen(this.paused || options.reducedMotion);
    this.wake();
  }

  destroy(): void {
    this.stopFrames?.();
    this.stopFrames = null;
    this.resizeObserver.disconnect();
    for (const layer of this.layers) {
      layer.scene.unmount();
      layer.el.remove();
    }
    this.layers = [];
    this.background.destroy();
    this.scenesEl.remove();
    this.host.style.background = "";
  }

  private setPalette(palette: Palette, now: number): void {
    this.palette = palette;
    this.background.setPalette(palette, now);
    this.host.style.background = previewGradientCss(palette);
  }

  private createLayer(style: StyleId, fadeFrom: number): Layer {
    const el = document.createElement("div");
    el.className = "stage__scene";
    el.style.opacity = "0";
    this.scenesEl.append(el);
    const scene = createScene(style);
    scene.mount(el, { ...this.options, theme: themeFor(PALETTES[style]) });
    if (this.width > 0) scene.resize(this.width, this.height, this.dpr);
    scene.setPaused(this.paused);
    this.feed(scene);
    return { el, scene, fadeFrom, startOpacity: 0, leaving: false, opacity: 0 };
  }

  private feed(scene: Scene): void {
    const content = this.content;
    switch (content.kind) {
      case "lyrics":
        scene.setLyrics(content.doc, content.meta);
        break;
      case "message":
        scene.setLyrics(null, content.meta);
        break;
      case "demo":
        scene.setLyrics(this.demo, DEMO_META);
        break;
      case "blank":
        scene.setLyrics(null, null);
        break;
    }
  }

  /** Lyrics time for this frame, including the small lead (ANTICIPATION_MS). */
  private lyricsTime(frame: Frame): number {
    const content = this.content;
    switch (content.kind) {
      case "demo":
        return demoTime(frame.now, this.demoEpoch) + ANTICIPATION_MS;
      case "lyrics":
        return this.position(frame) + content.doc.offsetMs + ANTICIPATION_MS;
      default:
        return this.position(frame);
    }
  }

  private readonly tick = (frame: Frame): void => {
    const started = import.meta.env.DEV ? performance.now() : 0;
    const now = frame.now;
    const dt = this.lastNow === null ? 0 : Math.max(0, now - this.lastNow);
    this.lastNow = now;
    const t = this.lyricsTime(frame);
    for (const layer of this.layers) {
      const fade = easeInOut(progress(now, layer.fadeFrom, CROSSFADE_MS));
      const opacity = layer.leaving
        ? layer.startOpacity * (1 - fade)
        : layer.startOpacity + (1 - layer.startOpacity) * fade;
      if (opacity !== layer.opacity) {
        layer.el.style.opacity = String(opacity);
        layer.opacity = opacity;
      }
      layer.scene.update(t, dt);
    }
    const gone = this.layers.filter((layer) => layer.leaving && layer.opacity <= 0);
    for (const layer of gone) {
      layer.scene.unmount();
      layer.el.remove();
    }
    if (gone.length > 0) this.layers = this.layers.filter((layer) => !gone.includes(layer));
    this.background.render(now);
    if (import.meta.env.DEV) directorCost.add(performance.now() - started);

    // Paused and nothing left to animate: stop asking for frames.
    const settled =
      this.paused &&
      now >= this.awakeUntil &&
      this.background.isSettled(now) &&
      this.layers.every((layer) => !layer.leaving && layer.opacity >= 1);
    if (settled && this.stopFrames) {
      this.stopFrames();
      this.stopFrames = null;
    }
  };

  private readonly onResize = (entries: ResizeObserverEntry[]): void => {
    const entry = entries[entries.length - 1];
    const { width, height } = entry.contentRect;
    const dpr = window.devicePixelRatio || 1;
    const device = entry.devicePixelContentBoxSize?.[0];
    this.background.resize(
      device ? device.inlineSize : width * dpr,
      device ? device.blockSize : height * dpr,
    );
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    for (const layer of this.layers) layer.scene.resize(width, height, dpr);
    this.wake();
  };
}

/** The scene colours for a palette (text tokens are the defaults until Phase 4). */
export function themeFor(palette: Palette): ThemeTokens {
  return { palette, text: DEFAULT_TEXT_TOKENS, labelInk: labelInk(palette) };
}

function sameMeta(a: TrackMeta, b: TrackMeta): boolean {
  return (
    a.title === b.title &&
    a.artist === b.artist &&
    a.demo === b.demo &&
    a.message?.title === b.message?.title &&
    a.message?.hint === b.message?.hint
  );
}

function offsetOf(content: StageContent): number {
  return content.kind === "lyrics" ? content.doc.offsetMs : 0;
}

/** Whether two contents look the same to a scene (an offset change doesn't count). */
export function sameShow(a: StageContent, b: StageContent): boolean {
  if (a.kind === "lyrics" && b.kind === "lyrics") {
    return a.doc.lines === b.doc.lines && sameMeta(a.meta, b.meta);
  }
  if (a.kind === "message" && b.kind === "message") return sameMeta(a.meta, b.meta);
  return a.kind === b.kind && (a.kind === "demo" || a.kind === "blank");
}
