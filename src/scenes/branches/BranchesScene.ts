// Branches (PROMPT.md §10.7), the drawing half. One SVG holds the main line
// (in chunks; the chunk under the tip is drawn partway with a dash), the
// branches (drawn out with a dash too), the nodes and the glowing tip. HTML
// labels sit on top, so words get the lyric font and its shadow. Both live in
// a "world" that slides left as the camera pans. Everything comes from
// branchesFrame(t); values that haven't changed aren't rewritten.

import { clamp, lerp } from "../../engine/easing";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import { iconElement } from "../../glyph/iconElement";
import type { Line, LyricsDoc } from "../../lyrics/types";
import { emMeasurer } from "../measure";
import { prepareWords, type WordTrack } from "../wordTrack";
import {
  LABEL_MAX,
  PAST_SCALE,
  branchesFrame,
  branchesLayout,
  curveY,
  messageLayout,
  type BranchNode,
  type BranchesLayout,
  type BranchesSize,
  type NodeState,
} from "./layout";
import "./branches.css";

const SVG_NS = "http://www.w3.org/2000/svg";
/** The active label's size, as a share of the stage (before the Size slider). */
const BASE_RATIO = 0.032;
/** The main line is drawn in chunks this wide, sampled every SAMPLE px. */
const CHUNK = 240;
const SAMPLE = 4;
/** Node parts and the label's distance from its node, in label sizes. */
const DOT = 0.13;
const RING = 0.3;
const HALO = 0.9;
const LABEL_GAP = 0.55;
let glowCount = 0;

interface Chunk {
  path: SVGPathElement;
  /** Length of the line from the chunk's start to each sample. */
  arcs: Float32Array;
  dash: string;
}

interface Item {
  branch: SVGPathElement;
  node: SVGGElement;
  halo: SVGCircleElement;
  ring: SVGCircleElement;
  label: HTMLDivElement;
  seen: number;
  values: Record<string, string>;
}

export class BranchesScene implements Scene {
  readonly id = "branches" as const;
  private ctx: SceneContext | null = null;
  private view: HTMLDivElement | null = null;
  private world: SVGGElement | null = null;
  private lineGroup: SVGGElement | null = null;
  private branchGroup: SVGGElement | null = null;
  private nodeGroup: SVGGElement | null = null;
  private tip: SVGGElement | null = null;
  private labels: HTMLDivElement | null = null;
  private glowId = "";
  private lines: Line[] = [];
  private track: WordTrack | null = null;
  private meta: TrackMeta | null = null;
  private data: BranchesLayout | null = null;
  private width = 0;
  private height = 0;
  private fontPx = 24;
  private readonly chunks = new Map<number, Chunk>();
  private readonly items = new Map<number, Item>();
  private frameId = 0;
  private last: Record<string, string> = {};

  mount(root: HTMLElement, ctx: SceneContext): void {
    this.ctx = ctx;
    this.glowId = `br-glow-${++glowCount}`;
    const view = div("br");
    const svg = svgEl("svg", { class: "br__svg", "aria-hidden": "true" });
    const defs = svgEl("defs");
    const glow = svgEl("radialGradient", { id: this.glowId });
    glow.append(
      svgEl("stop", { offset: "0", "stop-color": "currentColor", "stop-opacity": "0.6" }),
      svgEl("stop", { offset: "0.3", "stop-color": "currentColor", "stop-opacity": "0.2" }),
      svgEl("stop", { offset: "1", "stop-color": "currentColor", "stop-opacity": "0" }),
    );
    defs.append(glow);
    const world = svgEl("g");
    const lineGroup = svgEl("g", { class: "br__line" });
    const branchGroup = svgEl("g");
    const nodeGroup = svgEl("g");
    const tip = svgEl("g");
    tip.append(
      svgEl("circle", { class: "br__tip-halo", fill: `url(#${this.glowId})` }),
      svgEl("circle", { class: "br__tip-core" }),
    );
    world.append(lineGroup, branchGroup, nodeGroup, tip);
    svg.append(defs, world);
    const labels = div("br__labels");
    view.append(svg, labels);
    root.append(view);
    Object.assign(this, { view, world, lineGroup, branchGroup, nodeGroup, tip, labels });
    this.setTheme(ctx.theme);
    this.setOptions(ctx);
  }

  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void {
    this.meta = meta;
    this.lines = doc?.lines ?? [];
    this.track = doc ? prepareWords(doc.lines) : null;
    this.rebuild();
  }

  update(tMs: number): void {
    const ctx = this.ctx;
    const data = this.data;
    if (!ctx || !this.view) return;
    this.write(this.view, "opacity", data ? "1" : "0", (v) => (this.view!.style.opacity = v));
    if (!data) return;
    const frame = branchesFrame(data, this.lines, tMs, { reducedMotion: ctx.reducedMotion });
    const cam = -frame.camX;
    this.write(this.world, "transform", `translate(${cam.toFixed(1)} 0)`, (v) =>
      this.world?.setAttribute("transform", v),
    );
    this.write(this.labels, "transform", `translate3d(${cam.toFixed(1)}px, 0, 0)`, (v) => {
      if (this.labels) this.labels.style.transform = v;
    });
    this.drawLine(frame.camX, frame.tipX);
    this.drawNodes(frame.nodes);
    this.write(
      this.tip,
      "transform",
      `translate(${frame.tipX.toFixed(1)} ${frame.tipY.toFixed(1)})`,
      (v) => this.tip?.setAttribute("transform", v),
    );
  }

  setTheme(tokens: ThemeTokens): void {
    if (this.ctx) this.ctx = { ...this.ctx, theme: tokens };
    const style = this.view?.style;
    if (!style) return;
    style.setProperty("--br-primary", tokens.text.primary);
    style.setProperty("--br-secondary", tokens.text.secondary);
  }

  setOptions(options: SceneOptions): void {
    if (!this.ctx || !this.view) return;
    this.ctx = { ...this.ctx, ...options };
    this.view.style.setProperty("--br-font", options.fontFamily);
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
    this.chunks.clear();
    this.items.clear();
    this.view = this.world = this.lineGroup = this.branchGroup = this.nodeGroup = null;
    this.tip = this.labels = null;
    this.ctx = null;
  }

  /** Sizes from the stage and the Size slider; the geometry follows. */
  private layout(): void {
    const ctx = this.ctx;
    if (!ctx || !this.view || this.width === 0) return;
    this.fontPx =
      clamp(BASE_RATIO * Math.min(this.height, this.width * 0.62), 13, 40) * ctx.sizeScale;
    this.view.style.setProperty("--br-size", `${this.fontPx.toFixed(2)}px`);
    this.view.style.setProperty("--br-label-max", `${Math.floor(this.width * LABEL_MAX)}px`);
    const [halo, core] = this.tip?.children ?? [];
    halo?.setAttribute("r", (this.fontPx * 0.75).toFixed(1));
    core?.setAttribute("r", (this.fontPx * 0.17).toFixed(1));
    this.rebuild();
  }

  /** Lays the song out again (new lyrics, size, font or icon style). */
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
      this.data = branchesLayout(this.track, title, size);
    } else if (meta?.message) {
      const message = { text: meta.message.title, sub: meta.message.hint ?? "" };
      this.data = messageLayout(title, message, size);
    } else {
      this.data = null;
    }
  }

  private measuredSize(ctx: SceneContext): BranchesSize {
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

  /** The main line from the left edge of the view to the tip. */
  private drawLine(camX: number, tipX: number): void {
    const first = Math.max(0, Math.floor((camX - 40) / CHUNK));
    const last = Math.floor(Math.min(tipX, camX + this.width + 40) / CHUNK);
    for (const [j, chunk] of this.chunks) {
      if (j < first || j > last) {
        chunk.path.remove();
        this.chunks.delete(j);
      }
    }
    for (let j = first; j <= last; j++) {
      const chunk = this.chunks.get(j) ?? this.makeChunk(j);
      const into = tipX - j * CHUNK;
      const dash = into >= CHUNK ? "none" : `${arcAt(chunk, into).toFixed(1)} ${CHUNK * 4}`;
      if (dash !== chunk.dash) {
        chunk.path.setAttribute("stroke-dasharray", dash);
        chunk.dash = dash;
      }
    }
  }

  private makeChunk(j: number): Chunk {
    const size = { width: this.width, height: this.height };
    const count = CHUNK / SAMPLE + 1;
    const arcs = new Float32Array(count);
    let d = "";
    let px = 0;
    let py = 0;
    for (let k = 0; k < count; k++) {
      const x = j * CHUNK + k * SAMPLE;
      const y = curveY(x, size);
      d += `${k === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
      if (k > 0) arcs[k] = arcs[k - 1] + Math.hypot(x - px, y - py);
      px = x;
      py = y;
    }
    const path = svgEl("path", { d });
    this.lineGroup?.append(path);
    const chunk = { path, arcs, dash: "" };
    this.chunks.set(j, chunk);
    return chunk;
  }

  private drawNodes(states: NodeState[]): void {
    this.frameId += 1;
    for (const state of states) {
      const item = this.items.get(state.node.id) ?? this.makeItem(state.node);
      item.seen = this.frameId;
      this.writeItem(item, state);
    }
    for (const [id, item] of this.items) {
      if (item.seen !== this.frameId) {
        removeItem(item);
        this.items.delete(id);
      }
    }
  }

  private makeItem(node: BranchNode): Item {
    const px = this.fontPx;
    const f = (n: number) => n.toFixed(1);
    const branch = svgEl("path", {
      class: "br__branch",
      d: `M${f(node.ax)} ${f(node.ay)} Q${f(node.cx)} ${f(node.cy)} ${f(node.nx)} ${f(node.ny)}`,
      pathLength: "1",
      "stroke-dasharray": "1 1",
    });
    const group = svgEl("g", { transform: `translate(${f(node.nx)} ${f(node.ny)})` });
    const halo = svgEl("circle", { r: f(px * HALO), fill: `url(#${this.glowId})` });
    const ring = svgEl("circle", { class: "br__ring", r: f(px * RING) });
    const dot = svgEl("circle", { class: "br__dot", r: f(px * DOT) });
    group.append(halo, ring, dot);
    this.branchGroup?.append(branch);
    this.nodeGroup?.append(group);

    const label = div(`br__label ${node.up ? "is-up" : "is-down"}`);
    if (node.kind !== "word") label.classList.add(`is-${node.kind}`);
    const main = div("br__main");
    if (node.icon) main.append(iconElement(node.icon, this.ctx?.iconStyle ?? "glyph", "br__icon"));
    const text = document.createElement("span");
    text.textContent = node.text;
    main.append(text);
    label.append(main);
    if (node.sub) {
      const sub = div("br__sub");
      sub.textContent = node.sub;
      label.append(sub);
    }
    this.labels?.append(label);
    const item: Item = { branch, node: group, halo, ring, label, seen: 0, values: {} };
    this.items.set(node.id, item);
    return item;
  }

  private writeItem(item: Item, { node, grow, show, active }: NodeState): void {
    const set = (name: string, value: string, apply: (v: string) => void) => {
      if (item.values[name] !== value) {
        apply(value);
        item.values[name] = value;
      }
    };
    set("grow", (1 - grow).toFixed(3), (v) => item.branch.setAttribute("stroke-dashoffset", v));
    set("branch", lerp(0.35, 0.75, active).toFixed(3), (v) =>
      item.branch.setAttribute("opacity", v),
    );
    set("node", (show * lerp(0.45, 1, active)).toFixed(3), (v) =>
      item.node.setAttribute("opacity", v),
    );
    set("lit", active.toFixed(3), (v) => {
      item.ring.setAttribute("opacity", v);
      item.halo.setAttribute("opacity", v);
    });
    set("label", (show * lerp(0.35, 1, active)).toFixed(3), (v) => (item.label.style.opacity = v));
    set("bold", active >= 0.5 ? "1" : "0", (v) =>
      item.label.classList.toggle("is-active", v === "1"),
    );
    // The label's near edge stays a fixed gap from its node while it shrinks.
    const gap = LABEL_GAP * this.fontPx;
    const y = node.up ? node.ny - gap : node.ny + gap;
    const scale = lerp(PAST_SCALE, 1, active).toFixed(3);
    set(
      "transform",
      `translate(${node.nx.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${node.up ? "-100%" : "0"}) scale(${scale})`,
      (v) => (item.label.style.transform = v),
    );
  }

  private clearDrawing(): void {
    for (const chunk of this.chunks.values()) chunk.path.remove();
    this.chunks.clear();
    for (const item of this.items.values()) removeItem(item);
    this.items.clear();
    this.last = {};
  }

  private write(el: Element | null, name: string, value: string, apply: (v: string) => void): void {
    if (!el) return;
    const key = `${el.getAttribute("class") ?? el.tagName}:${name}`;
    if (this.last[key] === value) return;
    apply(value);
    this.last[key] = value;
  }
}

/** Length of a chunk's line from its start to `dx` px along. */
function arcAt(chunk: Chunk, dx: number): number {
  const k = clamp(dx / SAMPLE, 0, chunk.arcs.length - 1);
  const i = Math.floor(k);
  const next = Math.min(i + 1, chunk.arcs.length - 1);
  return lerp(chunk.arcs[i], chunk.arcs[next], k - i);
}

function removeItem(item: Item): void {
  item.branch.remove();
  item.node.remove();
  item.label.remove();
}

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}
