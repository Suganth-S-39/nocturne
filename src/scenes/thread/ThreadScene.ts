// Thread (PROMPT.md §10.10), the DOM half: copies threadFrame(t) into a few
// absolutely placed elements (the header, bubbles, typing dots, a note when
// there are no lyrics). Bubble rows are drawn exactly as the layout broke
// them, so the browser never wraps them differently; a bubble's body clips
// its words while it grows to fit a new one. Values that haven't changed
// aren't rewritten.

import { clamp } from "../../engine/easing";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import type { Line, LyricsDoc } from "../../lyrics/types";
import { DEFAULT_TEXT_TOKENS, THREAD_TOKENS } from "../../theme/palettes";
import { div, svgEl } from "../dom";
import { emMeasurer } from "../measure";
import { threadFrame, threadLayout, type ThreadItem, type ThreadLayout } from "./layout";
import "./thread.css";

/** Message text size, as a share of the stage (before the Size slider). */
const BASE_RATIO = 0.034;
/** Bubble text weight (the layout measures with the same). */
const WEIGHT = 500;

interface Placed {
  el: HTMLDivElement;
  seen: number;
  values: Record<string, string>;
}

export class ThreadScene implements Scene {
  readonly id = "thread" as const;
  private ctx: SceneContext | null = null;
  private view: HTMLDivElement | null = null;
  private lines: Line[] = [];
  private meta: TrackMeta | null = null;
  private hasLyrics = false;
  private data: ThreadLayout | null = null;
  private width = 0;
  private height = 0;
  private fontPx = 22;
  /** "Today 22:44", fixed when the song starts. */
  private stamp = "";
  private readonly elements = new Map<string, Placed>();
  private frameId = 0;

  mount(root: HTMLElement, ctx: SceneContext): void {
    this.ctx = ctx;
    const view = div("thread");
    root.append(view);
    this.view = view;
    this.setTheme(ctx.theme);
    this.setOptions(ctx);
  }

  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void {
    this.lines = doc?.lines ?? [];
    this.meta = meta;
    this.hasLyrics = doc !== null;
    const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    this.stamp = `Today ${time.format(new Date())}`;
    this.rebuild();
  }

  update(tMs: number): void {
    const ctx = this.ctx;
    const data = this.data;
    if (!ctx || !this.view) return;
    this.frameId += 1;
    if (data) {
      for (const item of threadFrame(data, tMs, { reducedMotion: ctx.reducedMotion })) {
        const element = this.elements.get(item.key) ?? this.create(item);
        element.seen = this.frameId;
        this.write(element, item);
      }
    }
    for (const [key, element] of this.elements) {
      if (element.seen !== this.frameId) {
        element.el.remove();
        this.elements.delete(key);
      }
    }
  }

  setTheme(tokens: ThemeTokens): void {
    if (this.ctx) this.ctx = { ...this.ctx, theme: tokens };
    const style = this.view?.style;
    if (!style) return;
    // Your Lyrics colour, if you've set one, colours the message text.
    const custom = tokens.text.primary !== DEFAULT_TEXT_TOKENS.primary;
    style.setProperty("--th-text", custom ? tokens.text.primary : THREAD_TOKENS.bubbleText);
    style.setProperty("--th-in", THREAD_TOKENS.bubbleIn);
    style.setProperty("--th-out", THREAD_TOKENS.bubbleOut);
    style.setProperty("--th-secondary", tokens.text.secondary);
  }

  setOptions(options: SceneOptions): void {
    if (!this.ctx || !this.view) return;
    this.ctx = { ...this.ctx, ...options };
    this.view.style.setProperty("--th-font", options.fontFamily);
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
    this.elements.clear();
    this.view = null;
    this.ctx = null;
  }

  private layout(): void {
    const ctx = this.ctx;
    if (!ctx || !this.view || this.width === 0) return;
    this.fontPx =
      clamp(BASE_RATIO * Math.min(this.height, this.width * 0.62), 14, 40) * ctx.sizeScale;
    this.rebuild();
  }

  /** Lays the song out again (new lyrics, size or font). */
  private rebuild(): void {
    for (const element of this.elements.values()) element.el.remove();
    this.elements.clear();
    const ctx = this.ctx;
    if (!ctx || !this.view || this.width === 0) {
      this.data = null;
      return;
    }
    const measure = emMeasurer(ctx.fontFamily, WEIGHT);
    const px = this.fontPx;
    const size = {
      width: this.width,
      height: this.height,
      fontPx: px,
      measure: (text: string) => measure(text) * px,
    };
    const meta = this.meta;
    const header =
      meta && !meta.demo && meta.title ? { title: meta.title, sub: meta.artist } : null;
    if (this.hasLyrics) {
      this.data = threadLayout(this.lines, size, { header });
    } else if (meta?.message) {
      this.data = threadLayout([], size, {
        header,
        note: { text: meta.message.title, sub: meta.message.hint ?? "" },
      });
    } else {
      this.data = null;
    }
    const m = this.data?.metrics;
    if (m) {
      const style = this.view.style;
      style.setProperty("--th-size", `${px.toFixed(2)}px`);
      style.setProperty("--th-line", `${m.lineH.toFixed(2)}px`);
      style.setProperty("--th-pad-x", `${m.padX.toFixed(2)}px`);
      style.setProperty("--th-pad-y", `${m.padY.toFixed(2)}px`);
    }
  }

  private create(item: ThreadItem): Placed {
    const el = div(`thread__item thread__${item.kind}`);
    if (item.side) el.classList.add(`is-${item.side}`);
    if (item.kind === "header") {
      const meta = this.meta;
      if (meta && !meta.demo && meta.title) {
        const title = div("thread__title");
        title.textContent = meta.artist ? `${meta.title} · ${meta.artist}` : meta.title;
        el.append(title);
      }
      const stamp = div("thread__stamp");
      stamp.textContent = this.stamp;
      el.append(stamp);
    } else if (item.kind === "note") {
      const message = this.meta?.message;
      const text = div("thread__note-text");
      text.textContent = message?.title ?? "";
      el.append(text);
      if (message?.hint) {
        const hint = div("thread__note-hint");
        hint.textContent = message.hint;
        el.append(hint);
      }
    } else {
      el.append(div("thread__body"), tail());
      if (item.kind === "typing") {
        const body = el.firstElementChild as HTMLDivElement;
        for (let i = 0; i < 3; i++) body.append(div("thread__dot"));
      }
    }
    this.view?.append(el);
    const element: Placed = { el, seen: 0, values: {} };
    this.elements.set(item.key, element);
    return element;
  }

  private write(element: Placed, item: ThreadItem): void {
    const { el, values } = element;
    const set = (name: string, value: string, apply: (v: string) => void) => {
      if (values[name] !== value) {
        apply(value);
        values[name] = value;
      }
    };
    set(
      "transform",
      `translate3d(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px, 0)`,
      (v) => (el.style.transform = v),
    );
    set("width", `${item.w.toFixed(1)}px`, (v) => (el.style.width = v));
    set("height", `${item.h.toFixed(1)}px`, (v) => (el.style.height = v));
    set("opacity", item.opacity.toFixed(3), (v) => (el.style.opacity = v));

    if (item.kind === "bubble" && item.shape) {
      const body = el.firstElementChild as HTMLDivElement;
      set("shown", String(item.shown), () => fillBubble(body, item));
      set("pop", item.pop.toFixed(3), (v) => {
        const word = body.querySelector<HTMLElement>(".thread__new");
        if (word) word.style.transform = v === "1.000" ? "" : `scale(${v})`;
      });
      set("tail", item.tail ? "1" : "0", (v) => el.classList.toggle("has-tail", v === "1"));
    } else if (item.kind === "typing") {
      set("tail", "1", () => el.classList.add("has-tail"));
      const still = this.ctx?.reducedMotion === true;
      const dots = el.querySelectorAll<HTMLElement>(".thread__dot");
      dots.forEach((dot, i) => {
        const wave = still ? 0 : Math.max(0, Math.sin(2 * Math.PI * (item.phase - i * 0.16)));
        set(`dot${i}`, wave.toFixed(2), (v) => {
          dot.style.transform = `translateY(${(-0.24 * Number(v)).toFixed(3)}em)`;
          dot.style.opacity = (0.45 + 0.55 * Number(v)).toFixed(2);
        });
      });
    }
  }
}

/** The rows a bubble shows now, with the newest word in its own span (it pops). */
function fillBubble(body: HTMLDivElement, item: ThreadItem): void {
  const rows = item.shape?.rows ?? [];
  const els = rows.map((row, i) => {
    const el = div("thread__row");
    if (i === rows.length - 1) {
      // The last row ends with the newest word (or a piece of a long one).
      const cut = row.lastIndexOf(" ");
      const before = cut >= 0 ? row.slice(0, cut + 1) : "";
      const word = document.createElement("span");
      word.className = "thread__new";
      word.textContent = cut >= 0 ? row.slice(cut + 1) : row;
      if (before) el.append(document.createTextNode(before));
      el.append(word);
    } else {
      el.textContent = row;
    }
    return el;
  });
  body.replaceChildren(...els);
}

/** A small pointer at the bubble's lower outside corner (mirrored on the right). */
function tail(): SVGSVGElement {
  const svg = svgEl("svg", { class: "thread__tail", viewBox: "0 0 10 10", "aria-hidden": "true" });
  svg.append(svgEl("path", { d: "M3 0H10V7Q6 7.5 0.5 10Q2.5 5.5 3 0Z" }));
  return svg;
}
