// Drift Wall (PROMPT.md §10.1), the DOM half. Each frame it asks layout.ts
// where everything is at time `t` and copies that into a small pool of word
// elements on a 3D-tilted plane: transforms, opacity and two custom
// properties that drive the label and the colour (driftWall.css). Elements
// are keyed by word, created when a word enters the window and removed when
// it leaves, so nothing on screen depends on earlier frames. Unchanged
// values aren't rewritten, which keeps style work to the moving words.
//
// The plane's slow sway is decorative and runs on its own clock, which stops
// while paused. With reduced motion the plane is flat and words fade in place.

import { clamp } from "../../engine/easing";
import { randomIn } from "../../engine/hash";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import type { LyricsDoc } from "../../lyrics/types";
import { emMeasurer } from "../measure";
import { prepareWall, wallFrame, ZIG_EM, type WallTrack, type WordFrame } from "./layout";
import "./driftWall.css";

const FONT_WEIGHT = 650;
/** Base font size as a share of the stage (the shorter of height and 62 % of width). */
const BASE_RATIO = 0.085;
/** The stack's anchor (newest row, left edge) as a share of the stage. */
const ANCHOR_X = 0.48;
const ANCHOR_Y = 0.6;
/** The plane's resting tilt and its sway (degrees, seconds). */
const TILT_Y = -12;
const TILT_X = 6;
const SWAY_DEG = 3;
const SWAY_PERIOD_S = 12;
const TAU = Math.PI * 2;

interface WordElement {
  el: HTMLDivElement;
  /** The last frame that showed this word (stale ones are removed). */
  seen: number;
  /** Last written values, to skip unchanged writes. */
  transform: string;
  opacity: string;
  size: string;
  label: string;
  dim: string;
}

export class DriftWallScene implements Scene {
  readonly id = "driftWall" as const;
  private ctx: SceneContext | null = null;
  private view: HTMLDivElement | null = null;
  private plane: HTMLDivElement | null = null;
  private card: HTMLDivElement | null = null;
  private interlude: HTMLDivElement | null = null;
  private track: WallTrack | null = null;
  private meta: TrackMeta | null = null;
  private readonly words = new Map<number, WordElement>();
  private frameId = 0;
  private width = 0;
  private height = 0;
  private base = 48;
  private maxWidth = 10;
  private swaySeconds = 0;
  private paused = false;
  private planeTransform = "";
  private cardOpacity = "";
  private interludeOpacity = "";

  mount(root: HTMLElement, ctx: SceneContext): void {
    this.ctx = ctx;
    const view = div("dw");
    const plane = div("dw__plane");
    const card = div("dw__card");
    const interlude = div("dw__interlude");
    interlude.textContent = "♪";
    plane.append(card, interlude);
    view.append(plane);
    root.append(view);
    Object.assign(this, { view, plane, card, interlude });
    this.setTheme(ctx.theme);
    this.setOptions(ctx);
  }

  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void {
    for (const word of this.words.values()) word.el.remove();
    this.words.clear();
    this.meta = meta;
    const measure = emMeasurer(this.ctx?.fontFamily ?? "sans-serif", FONT_WEIGHT);
    this.track = doc ? prepareWall(doc.lines, measure) : null;
    this.fillCard(doc !== null);
  }

  update(tMs: number, dtMs: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.plane) return;
    if (!this.paused && !ctx.reducedMotion) this.swaySeconds += Math.min(dtMs, 100) / 1000;
    this.placePlane(ctx.reducedMotion);

    if (!this.track) {
      this.setCardOpacity(this.meta?.message ? 1 : 0);
      this.setInterludeOpacity(0);
      return;
    }
    const frame = wallFrame(this.track, tMs, {
      showIntro: this.meta !== null && !this.meta.demo,
      reducedMotion: ctx.reducedMotion,
      maxWidth: this.maxWidth,
    });
    this.frameId += 1;
    for (const word of frame.words) {
      const element = this.words.get(word.key) ?? this.createWord(word);
      element.seen = this.frameId;
      this.writeWord(element, word);
    }
    for (const [key, element] of this.words) {
      if (element.seen !== this.frameId) {
        element.el.remove();
        this.words.delete(key);
      }
    }
    this.setCardOpacity(frame.intro);
    this.setInterludeOpacity(frame.interlude);
  }

  setTheme(tokens: ThemeTokens): void {
    const style = this.view?.style;
    if (!style) return;
    style.setProperty("--dw-primary", tokens.text.primary);
    style.setProperty("--dw-secondary", tokens.text.secondary);
    style.setProperty("--dw-label", tokens.text.highlightBg);
    style.setProperty("--dw-ink", tokens.labelInk);
  }

  setOptions(options: SceneOptions): void {
    if (!this.ctx || !this.view) return;
    const fontChanged = options.fontFamily !== this.ctx.fontFamily;
    this.ctx = { ...this.ctx, ...options };
    this.view.style.setProperty("--dw-font", options.fontFamily);
    this.view.classList.toggle("is-flat", options.reducedMotion);
    this.planeTransform = "";
    this.layout();
    // Widths were measured in the old font.
    if (fontChanged && this.track) {
      const measure = emMeasurer(options.fontFamily, FONT_WEIGHT);
      for (const word of this.track.words) word.width = measure(word.text);
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.layout();
  }

  unmount(): void {
    this.view?.remove();
    this.words.clear();
    this.view = this.plane = this.card = this.interlude = null;
    this.ctx = null;
  }

  /** Font size, anchor and the widest a word may be, from the stage size. */
  private layout(): void {
    const ctx = this.ctx;
    if (!ctx || !this.view || !this.plane || this.width === 0) return;
    const { width, height } = this;
    this.base = clamp(BASE_RATIO * Math.min(height, width * 0.62), 22, 110) * ctx.sizeScale;
    this.plane.style.fontSize = `${this.base.toFixed(2)}px`;
    this.view.style.setProperty("--dw-perspective", `${Math.max(900, height * 1.6).toFixed(0)}px`);
    // Room to the right of the anchor, less the zig-zag and the label's edge.
    const room = width * 0.96 - width * ANCHOR_X;
    this.maxWidth = Math.max(2, room / this.base - ZIG_EM - 0.4);
    this.view.style.setProperty("--dw-card-width", `${this.maxWidth.toFixed(2)}em`);
    this.planeTransform = "";
  }

  private placePlane(flat: boolean): void {
    if (!this.plane) return;
    const x = this.width * ANCHOR_X;
    const y = this.height * ANCHOR_Y;
    let transform: string;
    if (flat) {
      transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
    } else {
      const s = this.swaySeconds;
      const rotateY = TILT_Y + SWAY_DEG * Math.sin((TAU * s) / SWAY_PERIOD_S);
      const rotateX = TILT_X + 1.2 * Math.sin((TAU * s) / 17 + 1.1);
      const rotateZ = 0.8 * Math.sin((TAU * s) / 23 + 2.3);
      const driftX = 0.18 * this.base * Math.sin((TAU * s) / 29);
      const driftY = 0.12 * this.base * Math.sin((TAU * s) / 37 + 0.7);
      transform =
        `translate3d(${(x + driftX).toFixed(1)}px,${(y + driftY).toFixed(1)}px,0) ` +
        `rotateY(${rotateY.toFixed(3)}deg) rotateX(${rotateX.toFixed(3)}deg) ` +
        `rotateZ(${rotateZ.toFixed(3)}deg)`;
    }
    if (transform !== this.planeTransform) {
      this.plane.style.transform = transform;
      this.planeTransform = transform;
    }
  }

  private createWord(word: WordFrame): WordElement {
    const el = div("dw__word");
    const label = document.createElement("span");
    label.className = "dw__label";
    el.append(label, word.text);
    el.style.setProperty("--label-rotate", `${word.labelRotate.toFixed(2)}deg`);
    this.plane?.append(el);
    const element: WordElement = {
      el,
      seen: 0,
      transform: "",
      opacity: "",
      size: "",
      label: "",
      dim: "",
    };
    this.words.set(word.key, element);
    return element;
  }

  private writeWord(element: WordElement, word: WordFrame): void {
    const { el } = element;
    const px = this.base;
    const transform =
      `translate3d(${(word.x * px).toFixed(1)}px,${(word.y * px).toFixed(1)}px,` +
      `${(word.z * px).toFixed(1)}px) rotate(${word.rotate.toFixed(2)}deg)`;
    if (transform !== element.transform) {
      el.style.transform = transform;
      element.transform = transform;
    }
    const opacity = word.opacity.toFixed(3);
    if (opacity !== element.opacity) {
      el.style.opacity = opacity;
      element.opacity = opacity;
    }
    const size = `${word.size.toFixed(3)}em`;
    if (size !== element.size) {
      el.style.fontSize = size;
      element.size = size;
    }
    const label = word.label.toFixed(2);
    if (label !== element.label) {
      el.style.setProperty("--label", label);
      element.label = label;
    }
    const dim = word.dim.toFixed(2);
    if (dim !== element.dim) {
      el.style.setProperty("--dim", dim);
      element.dim = dim;
    }
  }

  /** Title card: the song before its first word, or the no-lyrics message. */
  private fillCard(hasLyrics: boolean): void {
    const card = this.card;
    if (!card) return;
    card.replaceChildren();
    this.cardOpacity = "";
    const meta = this.meta;
    if (!meta || meta.demo || (!hasLyrics && !meta.message)) return;
    const title = div("dw__card-title");
    const titleText = document.createElement("span");
    titleText.textContent = meta.title;
    title.append(titleText);
    card.append(title);
    if (meta.artist) card.append(textDiv("dw__card-artist", meta.artist));
    if (!hasLyrics && meta.message) {
      card.append(textDiv("dw__card-message", meta.message.title));
      if (meta.message.hint) card.append(textDiv("dw__card-hint", meta.message.hint));
    }
    // Sits where the stack will be, a little up and left of the anchor.
    const rotate = randomIn(meta.title.length, 7, -1.5, 1.5);
    card.style.transform = `translate3d(-0.3em,-2.6em,0) rotate(${rotate.toFixed(2)}deg)`;
  }

  private setCardOpacity(value: number): void {
    const opacity = value.toFixed(3);
    if (this.card && opacity !== this.cardOpacity) {
      this.card.style.opacity = opacity;
      this.cardOpacity = opacity;
    }
  }

  private setInterludeOpacity(value: number): void {
    const opacity = value.toFixed(3);
    if (this.interlude && opacity !== this.interludeOpacity) {
      this.interlude.style.opacity = opacity;
      this.interludeOpacity = opacity;
    }
  }
}

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function textDiv(className: string, text: string): HTMLDivElement {
  const el = div(className);
  el.textContent = text;
  return el;
}
