// Web (PROMPT.md §10.8), the drawing half. An SVG holds each shown web, with
// its rings, spokes and nodes (threads spin out with a dash), plus the spider
// on top. HTML labels sit above that in the lyric font. A web that's leaving
// fades as one piece. Everything comes from webFrame(t); values that haven't
// changed aren't rewritten.

import { clamp, lerp } from "../../engine/easing";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import type { LyricsDoc } from "../../lyrics/types";
import { div, dropUnless, glowGradient, svgEl, writer } from "../dom";
import { emMeasurer } from "../measure";
import { prepareWords, type WordTrack } from "../wordTrack";
import {
  LABEL_MAX,
  PAST_SCALE,
  SPIDER,
  messageLayout,
  webFrame,
  webLayout,
  type HubText,
  type Pin,
  type WebGroup,
  type WebLayout,
  type WebNode,
  type WebSize,
  type WebState,
} from "./layout";
import { spiderBody, spiderLegs } from "./spider";
import "./web.css";

/** The lit label's size, as a share of the stage (before the Size slider). */
const BASE_RATIO = 0.03;
/** Node parts, in label sizes: the dot, the lit ring and its glow. */
const DOT = 0.14;
const RING = 0.34;
const GLOW = 0.95;
let glowCount = 0;

interface NodeItem {
  node: SVGGElement;
  ring: SVGCircleElement;
  glow: SVGCircleElement;
  label: HTMLDivElement;
  values: Record<string, string>;
}

interface WebItem {
  svg: SVGGElement;
  threads: SVGGElement;
  dots: SVGGElement;
  labels: HTMLDivElement;
  spokes: Map<number, { el: SVGLineElement; values: Record<string, string> }>;
  chords: Map<number, { el: SVGPathElement; values: Record<string, string> }>;
  nodes: Map<number, NodeItem>;
  seen: number;
  values: Record<string, string>;
}

export class WebScene implements Scene {
  readonly id = "web" as const;
  private ctx: SceneContext | null = null;
  private view: HTMLDivElement | null = null;
  private webLayer: SVGGElement | null = null;
  private spider: SVGGElement | null = null;
  private legs: SVGPolylineElement[] = [];
  private labelLayer: HTMLDivElement | null = null;
  private glowId = "";
  private track: WordTrack | null = null;
  private meta: TrackMeta | null = null;
  private data: WebLayout | null = null;
  private width = 0;
  private height = 0;
  private fontPx = 24;
  private readonly webs = new Map<number, WebItem>();
  private frameId = 0;
  private last: Record<string, string> = {};

  mount(root: HTMLElement, ctx: SceneContext): void {
    this.ctx = ctx;
    this.glowId = `wb-glow-${++glowCount}`;
    const view = div("wb");
    const svg = svgEl("svg", { class: "wb__svg", "aria-hidden": "true" });
    const defs = svgEl("defs");
    defs.append(glowGradient(this.glowId));
    const webLayer = svgEl("g");
    const spider = svgEl("g", { class: "wb__spider" });
    svg.append(defs, webLayer, spider);
    const labelLayer = div("wb__labels");
    view.append(svg, labelLayer);
    root.append(view);
    Object.assign(this, { view, webLayer, spider, labelLayer });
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
    const frame = webFrame(data, tMs, { reducedMotion: ctx.reducedMotion });
    this.frameId += 1;
    for (const state of frame.webs) {
      const key = state.group.line;
      const item = this.webs.get(key) ?? this.makeWeb(state.group, key);
      item.seen = this.frameId;
      this.writeWeb(item, state);
    }
    for (const [key, item] of this.webs) {
      if (item.seen !== this.frameId) {
        item.svg.remove();
        item.labels.remove();
        this.webs.delete(key);
      }
    }
    const { spider } = frame;
    const f = (n: number) => n.toFixed(1);
    this.write(
      "spider",
      `translate(${f(spider.x)} ${f(spider.y)}) rotate(${((spider.angle * 180) / Math.PI).toFixed(1)})`,
      (v) => this.spider?.setAttribute("transform", v),
    );
    this.write("legs", spider.phase.toFixed(3), (v) => {
      const points = spiderLegs(Number(v), SPIDER * this.fontPx);
      this.legs.forEach((leg, i) => leg.setAttribute("points", points[i]));
    });
  }

  setTheme(tokens: ThemeTokens): void {
    if (this.ctx) this.ctx = { ...this.ctx, theme: tokens };
    const style = this.view?.style;
    if (!style) return;
    style.setProperty("--wb-primary", tokens.text.primary);
    style.setProperty("--wb-secondary", tokens.text.secondary);
  }

  setOptions(options: SceneOptions): void {
    if (!this.ctx || !this.view) return;
    this.ctx = { ...this.ctx, ...options };
    this.view.style.setProperty("--wb-font", options.fontFamily);
    this.layout();
  }

  setPaused(): void {}

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.layout();
  }

  unmount(): void {
    this.view?.remove();
    this.webs.clear();
    this.view = this.webLayer = this.spider = this.labelLayer = null;
    this.legs = [];
    this.ctx = null;
  }

  /** Sizes from the stage and the Size slider; the webs and the spider follow. */
  private layout(): void {
    const ctx = this.ctx;
    if (!ctx || !this.view || this.width === 0) return;
    this.fontPx =
      clamp(BASE_RATIO * Math.min(this.height, this.width * 0.62), 13, 38) * ctx.sizeScale;
    this.view.style.setProperty("--wb-label-max", `${Math.floor(this.width * LABEL_MAX)}px`);
    this.view.style.setProperty("--wb-size", `${this.fontPx.toFixed(2)}px`);
    this.drawSpider();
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
      this.data = webLayout(this.track, title, size);
    } else if (meta?.message) {
      const message = { text: meta.message.title, sub: meta.message.hint ?? "" };
      this.data = messageLayout(title, message, size);
    } else {
      this.data = null;
    }
  }

  private measuredSize(ctx: SceneContext): WebSize {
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

  /** The spider's body for the current size; its legs move per frame. */
  private drawSpider(): void {
    const spider = this.spider;
    if (!spider) return;
    const s = SPIDER * this.fontPx;
    const parts = spiderBody(s).map((e) =>
      svgEl("ellipse", {
        class: "wb__spider-body",
        cx: e.cx.toFixed(2),
        cy: e.cy.toFixed(2),
        rx: e.rx.toFixed(2),
        ry: e.ry.toFixed(2),
      }),
    );
    this.legs = spiderLegs(0, s).map((points) =>
      svgEl("polyline", { class: "wb__spider-leg", points }),
    );
    spider.style.setProperty("--wb-leg", `${Math.max(1, s * 0.09).toFixed(2)}px`);
    spider.replaceChildren(...this.legs, ...parts);
    delete this.last.legs;
  }

  private makeWeb(group: WebGroup, key: number): WebItem {
    const svg = svgEl("g");
    const threads = svgEl("g", { class: "wb__threads" });
    const dots = svgEl("g");
    svg.append(threads, dots);
    const labels = div("wb__group-labels");
    labels.style.setProperty("--wb-size", `${(this.fontPx * group.scale).toFixed(2)}px`);
    for (const text of group.texts) labels.append(this.hubLabel(text));
    this.webLayer?.append(svg);
    this.labelLayer?.append(labels);
    const item: WebItem = {
      svg,
      threads,
      dots,
      labels,
      spokes: new Map(),
      chords: new Map(),
      nodes: new Map(),
      seen: 0,
      values: {},
    };
    this.webs.set(key, item);
    return item;
  }

  private writeWeb(item: WebItem, state: WebState): void {
    const { group } = state;
    writer(item.values)("opacity", state.opacity.toFixed(3), (v) => {
      item.svg.setAttribute("opacity", v);
      item.labels.style.opacity = v;
    });
    const f = (n: number) => n.toFixed(1);
    state.chords.forEach(({ chord, grow }) => {
      const index = chord.index;
      let thread = item.chords.get(index);
      if (!thread) {
        const el = svgEl("path", {
          class: "wb__ring",
          d: `M${f(chord.x1)} ${f(chord.y1)} Q${f(chord.cx)} ${f(chord.cy)} ${f(chord.x2)} ${f(chord.y2)}`,
          pathLength: "1",
          "stroke-dasharray": "1 1",
        });
        item.threads.prepend(el);
        thread = { el, values: {} };
        item.chords.set(index, thread);
      }
      const el = thread.el;
      writer(thread.values)("grow", (1 - grow).toFixed(3), (v) =>
        el.setAttribute("stroke-dashoffset", v),
      );
    });
    state.spokes.forEach(({ spoke, grow }) => {
      const index = spoke.index;
      let thread = item.spokes.get(index);
      if (!thread) {
        const el = svgEl("line", {
          class: "wb__spoke",
          x1: f(spoke.x1),
          y1: f(spoke.y1),
          x2: f(spoke.x2),
          y2: f(spoke.y2),
          pathLength: "1",
          "stroke-dasharray": "1 1",
        });
        item.threads.append(el);
        thread = { el, values: {} };
        item.spokes.set(index, thread);
      }
      const el = thread.el;
      writer(thread.values)("grow", (1 - grow).toFixed(3), (v) =>
        el.setAttribute("stroke-dashoffset", v),
      );
    });
    for (const { node, show, active } of state.nodes) {
      const nodeItem = item.nodes.get(node.id) ?? this.makeNode(item, node, group.scale);
      const set = writer(nodeItem.values);
      set("node", (show * lerp(0.5, 1, active)).toFixed(3), (v) =>
        nodeItem.node.setAttribute("opacity", v),
      );
      set("lit", active.toFixed(3), (v) => {
        nodeItem.ring.setAttribute("opacity", v);
        nodeItem.glow.setAttribute("opacity", v);
      });
      set("label", (show * lerp(0.35, 1, active)).toFixed(3), (v) => {
        nodeItem.label.style.opacity = v;
      });
      set("bold", active >= 0.5 ? "1" : "0", (v) =>
        nodeItem.label.classList.toggle("is-active", v === "1"),
      );
      set("scale", lerp(PAST_SCALE, 1, active).toFixed(3), (v) =>
        nodeItem.label.style.setProperty("--wb-scale", v),
      );
    }
    // After seeking back, threads and words not spun yet at `t` go.
    if (item.chords.size > state.chords.length) {
      const keep = new Set(state.chords.map(({ chord }) => chord.index));
      dropUnless(item.chords, keep, (thread) => thread.el.remove());
    }
    if (item.spokes.size > state.spokes.length) {
      const keep = new Set(state.spokes.map(({ spoke }) => spoke.index));
      dropUnless(item.spokes, keep, (thread) => thread.el.remove());
    }
    if (item.nodes.size > state.nodes.length) {
      const keep = new Set(state.nodes.map(({ node }) => node.id));
      dropUnless(item.nodes, keep, (nodeItem) => {
        nodeItem.node.remove();
        nodeItem.label.remove();
      });
    }
  }

  private makeNode(item: WebItem, node: WebNode, scale: number): NodeItem {
    const px = this.fontPx * scale;
    const f = (n: number) => n.toFixed(1);
    const group = svgEl("g", { transform: `translate(${f(node.x)} ${f(node.y)})`, opacity: "0" });
    const glow = svgEl("circle", { r: f(px * GLOW), fill: `url(#${this.glowId})`, opacity: "0" });
    const ring = svgEl("circle", { class: "wb__ring-node", r: f(px * RING), opacity: "0" });
    const dot = svgEl("circle", { class: "wb__dot", r: f(Math.max(1.5, px * DOT)) });
    group.append(glow, ring, dot);
    item.dots.append(group);
    const label = this.pinned(node.label, "wb__label");
    label.style.opacity = "0";
    // In its own span, so a word too long for the window ends in an ellipsis.
    const text = document.createElement("span");
    text.className = "wb__text";
    text.textContent = node.text;
    label.append(text);
    item.labels.append(label);
    const nodeItem: NodeItem = { node: group, ring, glow, label, values: {} };
    item.nodes.set(node.id, nodeItem);
    return nodeItem;
  }

  /** A label pinned at `pin`, the right part of it on the pin, shrinking toward it. */
  private pinned(pin: Pin, className: string): HTMLDivElement {
    const label = div(className);
    label.style.left = `${pin.x.toFixed(1)}px`;
    label.style.top = `${pin.y.toFixed(1)}px`;
    label.style.setProperty("--wb-ox", `${-pin.ox * 100}%`);
    label.style.setProperty("--wb-oy", `${-pin.oy * 100}%`);
    label.style.transformOrigin = `${pin.ox * 100}% ${pin.oy * 100}%`;
    return label;
  }

  private hubLabel(text: HubText): HTMLDivElement {
    const label = this.pinned(text.label, "wb__label is-hub is-active");
    const main = document.createElement("span");
    main.className = "wb__text";
    main.textContent = text.text;
    label.append(main);
    if (text.sub) {
      const sub = div("wb__sub");
      sub.textContent = text.sub;
      label.append(sub);
    }
    return label;
  }

  private clearDrawing(): void {
    for (const item of this.webs.values()) {
      item.svg.remove();
      item.labels.remove();
    }
    this.webs.clear();
    this.last = {};
  }

  private write(name: string, value: string, apply: (v: string) => void): void {
    writer(this.last)(name, value, apply);
  }
}
