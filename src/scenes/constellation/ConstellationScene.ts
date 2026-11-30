// Constellation (PROMPT.md §10.9), the drawing half. An SVG holds each shown
// constellation's lines and four-point stars; HTML labels sit on top in the
// lyric font. A constellation that's leaving fades, drifts and shrinks as one
// piece (an SVG group and a label box with the same transform). Behind it, a
// sky of tiny stars twinkles: they're drawn once into three canvas layers
// whose opacity the compositor animates, so twinkling costs no frames. It
// stops while paused and holds still with reduced motion. Everything else
// comes from constellationFrame(t); values that haven't changed aren't
// rewritten.

import { clamp, lerp } from "../../engine/easing";
import { random01 } from "../../engine/hash";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import type { LyricsDoc } from "../../lyrics/types";
import { div, dropUnless, glowGradient, svgEl, writer } from "../dom";
import { emMeasurer } from "../measure";
import { prepareWords, type WordTrack } from "../wordTrack";
import {
  LABEL_GAP,
  LABEL_MAX,
  PAST_SCALE,
  constellationFrame,
  constellationLayout,
  messageLayout,
  type ConstellationLayout,
  type ConstellationSize,
  type Group,
  type GroupState,
  type Star,
  type StarState,
} from "./layout";
import "./constellation.css";

/** The lit label's size, as a share of the stage (before the Size slider). */
const BASE_RATIO = 0.03;
/** Star parts, in label sizes: the lit and past star, its ring and glow. */
const STAR_LIT = 0.42;
const STAR_PAST = 0.24;
const RING = 0.72;
const GLOW = 1.3;
/** The sparkle: a four-point star with gently curved sides, radius 1. */
const SPARKLE = "M0 -1 Q0.16 -0.16 1 0 Q0.16 0.16 0 1 Q-0.16 0.16 -1 0 Q-0.16 -0.16 0 -1 Z";
/** Background stars: one per this many square px, in three twinkling layers. */
const SKY_DENSITY = 9000;
const SKY_LAYERS = 3;
let glowCount = 0;

interface StarItem {
  trace: SVGLineElement | null;
  node: SVGGElement;
  glow: SVGCircleElement;
  ring: SVGCircleElement;
  sparkle: SVGPathElement;
  label: HTMLDivElement;
  values: Record<string, string>;
}

interface GroupItem {
  svg: SVGGElement;
  labels: HTMLDivElement;
  stars: Map<number, StarItem>;
  seen: number;
  values: Record<string, string>;
}

export class ConstellationScene implements Scene {
  readonly id = "constellation" as const;
  private ctx: SceneContext | null = null;
  private view: HTMLDivElement | null = null;
  private sky: HTMLCanvasElement[] = [];
  private groupLayer: SVGGElement | null = null;
  private labelLayer: HTMLDivElement | null = null;
  private glowId = "";
  private track: WordTrack | null = null;
  private meta: TrackMeta | null = null;
  private data: ConstellationLayout | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private fontPx = 24;
  private readonly groups = new Map<number, GroupItem>();
  private frameId = 0;
  private last: Record<string, string> = {};

  mount(root: HTMLElement, ctx: SceneContext): void {
    this.ctx = ctx;
    this.glowId = `cn-glow-${++glowCount}`;
    const view = div("cn");
    const skyBox = div("cn__sky");
    this.sky = Array.from({ length: SKY_LAYERS }, (_, i) => {
      const canvas = document.createElement("canvas");
      canvas.className = `cn__sky-layer is-${i + 1}`;
      skyBox.append(canvas);
      return canvas;
    });
    const svg = svgEl("svg", { class: "cn__svg", "aria-hidden": "true" });
    const defs = svgEl("defs");
    defs.append(glowGradient(this.glowId));
    const groupLayer = svgEl("g");
    svg.append(defs, groupLayer);
    const labelLayer = div("cn__labels");
    view.append(skyBox, svg, labelLayer);
    root.append(view);
    Object.assign(this, { view, groupLayer, labelLayer });
    this.setTheme(ctx.theme);
    this.setOptions(ctx);
  }

  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void {
    this.meta = meta;
    this.track = doc ? prepareWords(doc.lines) : null;
    this.rebuild();
  }

  update(tMs: number): void {
    const ctx = this.ctx;
    const data = this.data;
    if (!ctx || !this.view) return;
    const view = this.view;
    this.write("view:opacity", data ? "1" : "0", (v) => (view.style.opacity = v));
    if (!data) return;
    const frame = constellationFrame(data, tMs, { reducedMotion: ctx.reducedMotion });
    this.frameId += 1;
    for (const state of frame.groups) {
      const key = state.group.line;
      const item = this.groups.get(key) ?? this.makeGroup(state.group, key);
      item.seen = this.frameId;
      this.writeGroup(item, state);
    }
    for (const [key, item] of this.groups) {
      if (item.seen !== this.frameId) {
        item.svg.remove();
        item.labels.remove();
        this.groups.delete(key);
      }
    }
  }

  setTheme(tokens: ThemeTokens): void {
    if (this.ctx) this.ctx = { ...this.ctx, theme: tokens };
    const style = this.view?.style;
    if (!style) return;
    style.setProperty("--cn-primary", tokens.text.primary);
    style.setProperty("--cn-secondary", tokens.text.secondary);
  }

  setOptions(options: SceneOptions): void {
    if (!this.ctx || !this.view) return;
    this.ctx = { ...this.ctx, ...options };
    this.view.style.setProperty("--cn-font", options.fontFamily);
    this.view.classList.toggle("is-still", options.reducedMotion);
    this.layout();
  }

  /** The sky stops twinkling while paused. */
  setPaused(paused: boolean): void {
    this.view?.classList.toggle("is-paused", paused);
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.drawSky();
    this.layout();
  }

  unmount(): void {
    this.view?.remove();
    this.groups.clear();
    this.view = this.groupLayer = this.labelLayer = null;
    this.sky = [];
    this.ctx = null;
  }

  /** Sizes from the stage and the Size slider; the constellations follow. */
  private layout(): void {
    const ctx = this.ctx;
    if (!ctx || !this.view || this.width === 0) return;
    this.fontPx =
      clamp(BASE_RATIO * Math.min(this.height, this.width * 0.62), 13, 38) * ctx.sizeScale;
    this.view.style.setProperty("--cn-label-max", `${Math.floor(this.width * LABEL_MAX)}px`);
    this.rebuild();
  }

  private rebuild(): void {
    this.clearDrawing();
    const ctx = this.ctx;
    if (!ctx || this.width === 0) {
      this.data = null;
      return;
    }
    const size = this.measuredSize(ctx);
    const meta = this.meta;
    const title = meta && !meta.demo && meta.title ? { text: meta.title, sub: meta.artist } : null;
    if (this.track) {
      this.data = constellationLayout(this.track, title, size);
    } else if (meta?.message) {
      const message = { text: meta.message.title, sub: meta.message.hint ?? "" };
      this.data = messageLayout(title, message, size);
    } else {
      this.data = null;
    }
  }

  private measuredSize(ctx: SceneContext): ConstellationSize {
    const bold = emMeasurer(ctx.fontFamily, 700);
    const regular = emMeasurer(ctx.fontFamily, 500);
    const px = this.fontPx;
    return {
      width: this.width,
      height: this.height,
      fontPx: px,
      measure: (text, isBold) => (isBold ? bold(text) : regular(text)) * px,
    };
  }

  /** The background stars, drawn once per size into the three layers. */
  private drawSky(): void {
    const { width, height, dpr } = this;
    if (width === 0) return;
    const count = Math.round(clamp((width * height) / SKY_DENSITY, 40, 220));
    const pens = this.sky.map((canvas) => {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const pen = canvas.getContext("2d");
      pen?.setTransform(dpr, 0, 0, dpr, 0, 0);
      pen?.clearRect(0, 0, width, height);
      return pen;
    });
    for (let i = 0; i < count; i++) {
      const pen = pens[i % SKY_LAYERS];
      if (!pen) continue;
      const r = 0.45 + random01(i, 3) * 0.9;
      pen.globalAlpha = 0.25 + random01(i, 4) * 0.55;
      pen.fillStyle = "#ffffff";
      pen.beginPath();
      pen.arc(random01(i, 1) * width, random01(i, 2) * height, r, 0, Math.PI * 2);
      pen.fill();
    }
  }

  private makeGroup(group: Group, key: number): GroupItem {
    const svg = svgEl("g", { class: "cn__group" });
    const labels = div("cn__group-labels");
    labels.style.setProperty("--cn-size", `${(this.fontPx * group.scale).toFixed(2)}px`);
    labels.style.transformOrigin = `${group.centre.x.toFixed(1)}px ${group.centre.y.toFixed(1)}px`;
    this.groupLayer?.append(svg);
    this.labelLayer?.append(labels);
    const item: GroupItem = { svg, labels, stars: new Map(), seen: 0, values: {} };
    this.groups.set(key, item);
    return item;
  }

  private writeGroup(item: GroupItem, state: GroupState): void {
    const { group } = state;
    const set = writer(item.values);
    const { x: cx, y: cy } = group.centre;
    const f = (n: number) => n.toFixed(2);
    set(
      "svg",
      `translate(${f(cx + state.dx)} ${f(cy + state.dy)}) scale(${f(state.scale)}) translate(${f(-cx)} ${f(-cy)})`,
      (v) => item.svg.setAttribute("transform", v),
    );
    set("labels", `translate(${f(state.dx)}px, ${f(state.dy)}px) scale(${f(state.scale)})`, (v) => {
      item.labels.style.transform = v;
    });
    set("opacity", state.opacity.toFixed(3), (v) => {
      item.svg.setAttribute("opacity", v);
      item.labels.style.opacity = v;
    });
    state.stars.forEach((star, i) => {
      const starItem =
        item.stars.get(star.star.id) ??
        this.makeStar(
          item,
          star.star,
          group,
          i > 0 && group.traced ? state.stars[i - 1].star : null,
        );
      this.writeStar(starItem, star, group.scale);
    });
    // After seeking back, stars of words not sung yet at `t` go.
    if (item.stars.size > state.stars.length) {
      const keep = new Set(state.stars.map(({ star }) => star.id));
      dropUnless(item.stars, keep, (starItem) => {
        starItem.trace?.remove();
        starItem.node.remove();
        starItem.label.remove();
      });
    }
  }

  private makeStar(item: GroupItem, star: Star, group: Group, from: Star | null): StarItem {
    const px = this.fontPx * group.scale;
    const f = (n: number) => n.toFixed(1);
    // The line from the previous star goes under the stars.
    let trace: SVGLineElement | null = null;
    if (from) {
      trace = svgEl("line", {
        class: "cn__trace",
        x1: f(from.x),
        y1: f(from.y),
        x2: f(star.x),
        y2: f(star.y),
        pathLength: "1",
        "stroke-dasharray": "1 1",
        "stroke-dashoffset": "1",
      });
      item.svg.prepend(trace);
    }
    const node = svgEl("g", { transform: `translate(${f(star.x)} ${f(star.y)})` });
    const glow = svgEl("circle", { r: f(px * GLOW), fill: `url(#${this.glowId})`, opacity: "0" });
    const ring = svgEl("circle", { class: "cn__ring", r: f(px * RING), opacity: "0" });
    const sparkle = svgEl("path", { class: "cn__star", d: SPARKLE });
    node.append(glow, ring, sparkle);
    item.svg.append(node);

    const label = div(`cn__label ${star.above ? "is-above" : "is-below"}`);
    if (star.kind !== "word") label.classList.add(`is-${star.kind}`);
    const text = document.createElement("span");
    text.className = "cn__text";
    text.textContent = star.text;
    label.append(text);
    if (star.sub) {
      const sub = div("cn__sub");
      sub.textContent = star.sub;
      label.append(sub);
    }
    const gap = LABEL_GAP * px;
    const y = star.above ? star.y - gap : star.y + gap;
    label.style.left = `${f(star.x)}px`;
    label.style.top = `${f(y)}px`;
    item.labels.append(label);

    const starItem: StarItem = { trace, node, glow, ring, sparkle, label, values: {} };
    item.stars.set(star.id, starItem);
    return starItem;
  }

  private writeStar(item: StarItem, state: StarState, groupScale: number): void {
    const set = writer(item.values);
    const { trace, show, active } = state;
    const px = this.fontPx * groupScale;
    if (item.trace) {
      const line = item.trace;
      set("trace", (1 - trace).toFixed(3), (v) => line.setAttribute("stroke-dashoffset", v));
    }
    // The star pops in, lit and big, then shrinks and dims with its turn.
    const r = px * lerp(STAR_PAST, STAR_LIT, active) * lerp(0.4, 1, show);
    set("star", `scale(${r.toFixed(2)})`, (v) => item.sparkle.setAttribute("transform", v));
    set("node", (show * lerp(0.55, 1, active)).toFixed(3), (v) =>
      item.node.setAttribute("opacity", v),
    );
    set("lit", active.toFixed(3), (v) => {
      item.ring.setAttribute("opacity", v);
      item.glow.setAttribute("opacity", v);
    });
    set("label", (show * lerp(0.4, 1, active)).toFixed(3), (v) => (item.label.style.opacity = v));
    set("bold", active >= 0.5 ? "1" : "0", (v) =>
      item.label.classList.toggle("is-active", v === "1"),
    );
    set("scale", lerp(PAST_SCALE, 1, active).toFixed(3), (v) =>
      item.label.style.setProperty("--cn-scale", v),
    );
  }

  private clearDrawing(): void {
    for (const item of this.groups.values()) {
      item.svg.remove();
      item.labels.remove();
    }
    this.groups.clear();
    this.last = {};
  }

  private write(name: string, value: string, apply: (v: string) => void): void {
    writer(this.last)(name, value, apply);
  }
}
