// Glyph (PROMPT.md §10.3), the DOM half: copies layout.ts's frame into a
// few word rows (icon + word, the current one in a white tape box) centred
// on the stage, plus the huge, faint "ghost" of the current word's icon
// behind them. Like Drift Wall, rows are keyed by word and every value comes
// from the frame, so nothing depends on earlier frames; unchanged values
// aren't rewritten.

import { clamp } from "../../engine/easing";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import { iconElement } from "../../glyph/iconElement";
import type { IconId } from "../../glyph/icons";
import type { LyricsDoc } from "../../lyrics/types";
import { DEFAULT_TEXT_TOKENS } from "../../theme/palettes";
import { prepareWords, type WordTrack } from "../wordTrack";
import { glyphFrame, wordIcons, type GlyphWord } from "./layout";
import "./glyph.css";

const BASE_RATIO = 0.07;
/** Where the newest row sits, as a share of the stage height. */
const ANCHOR_Y = 0.62;

interface Row {
  el: HTMLDivElement;
  seen: number;
  values: Record<string, string>;
}

export class GlyphScene implements Scene {
  readonly id = "glyph" as const;
  private ctx: SceneContext | null = null;
  private view: HTMLDivElement | null = null;
  private stack: HTMLDivElement | null = null;
  private ghost: HTMLDivElement | null = null;
  private card: HTMLDivElement | null = null;
  private interlude: HTMLDivElement | null = null;
  private track: WordTrack | null = null;
  private icons: (IconId | null)[] = [];
  private meta: TrackMeta | null = null;
  private readonly rows = new Map<number, Row>();
  private frameId = 0;
  private base = 40;
  private ghostKey = -1;
  private last: Record<string, string> = {};

  mount(root: HTMLElement, ctx: SceneContext): void {
    this.ctx = ctx;
    const view = div("glyph");
    const ghost = div("glyph__ghost");
    const stack = div("glyph__stack");
    const card = div("glyph__card");
    const interlude = div("glyph__interlude");
    interlude.textContent = "♪";
    view.append(ghost, stack, card, interlude);
    root.append(view);
    Object.assign(this, { view, stack, ghost, card, interlude });
    this.setTheme(ctx.theme);
    this.setOptions(ctx);
  }

  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void {
    this.clearRows();
    this.meta = meta;
    this.track = doc ? prepareWords(doc.lines) : null;
    this.icons = this.track ? wordIcons(this.track) : [];
    this.ghostKey = -1;
    this.fillCard(doc !== null);
  }

  update(tMs: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.stack) return;
    if (!this.track) {
      this.write(this.card, "opacity", this.meta?.message ? "1" : "0");
      this.write(this.interlude, "opacity", "0");
      this.setGhost(null, 0, 0);
      return;
    }
    const frame = glyphFrame(this.track, this.icons, tMs, {
      showIntro: this.meta !== null && !this.meta.demo,
      reducedMotion: ctx.reducedMotion,
    });
    this.frameId += 1;
    for (const word of frame.words) {
      const row = this.rows.get(word.key) ?? this.createRow(word);
      row.seen = this.frameId;
      this.writeRow(row, word);
    }
    for (const [key, row] of this.rows) {
      if (row.seen !== this.frameId) {
        row.el.remove();
        this.rows.delete(key);
      }
    }
    this.setGhost(frame.ghost?.icon ?? null, frame.ghost?.key ?? -1, frame.ghost?.opacity ?? 0);
    this.write(this.card, "opacity", frame.intro.toFixed(3));
    this.write(this.interlude, "opacity", frame.interlude.toFixed(3));
  }

  setTheme(tokens: ThemeTokens): void {
    const style = this.view?.style;
    if (this.ctx) this.ctx = { ...this.ctx, theme: tokens };
    if (!style) return;
    // Glyph's tape box is solid white unless you've picked your own colour.
    const box =
      tokens.text.highlightBg === DEFAULT_TEXT_TOKENS.highlightBg
        ? "#FFFFFF"
        : tokens.text.highlightBg;
    style.setProperty("--gl-primary", tokens.text.primary);
    style.setProperty("--gl-secondary", tokens.text.secondary);
    style.setProperty("--gl-box", box);
    style.setProperty("--gl-ink", tokens.labelInk);
  }

  setOptions(options: SceneOptions): void {
    if (!this.ctx || !this.view) return;
    const iconsChanged = options.iconStyle !== this.ctx.iconStyle;
    this.ctx = { ...this.ctx, ...options };
    this.view.style.setProperty("--gl-font", options.fontFamily);
    this.layout();
    if (iconsChanged) {
      // Icons are drawn per style: start the rows and ghost again.
      this.clearRows();
      this.ghostKey = -1;
    }
  }

  setPaused(): void {}

  resize(width: number, height: number): void {
    if (!this.view) return;
    this.view.dataset.width = String(width);
    this.view.dataset.height = String(height);
    this.layout();
  }

  unmount(): void {
    this.view?.remove();
    this.rows.clear();
    this.view = this.stack = this.ghost = this.card = this.interlude = null;
    this.ctx = null;
  }

  private layout(): void {
    const ctx = this.ctx;
    const view = this.view;
    if (!ctx || !view || !this.stack) return;
    const width = Number(view.dataset.width ?? 0);
    const height = Number(view.dataset.height ?? 0);
    if (width === 0) return;
    this.base = clamp(BASE_RATIO * Math.min(height, width * 0.62), 20, 100) * ctx.sizeScale;
    this.stack.style.fontSize = `${this.base.toFixed(2)}px`;
    this.stack.style.transform = `translate(${(width / 2).toFixed(1)}px, ${(height * ANCHOR_Y).toFixed(1)}px)`;
    view.style.setProperty("--gl-ghost", `${(height * 0.35).toFixed(0)}px`);
    for (const row of this.rows.values()) row.values = {};
  }

  private createRow(word: GlyphWord): Row {
    const el = div("glyph__word");
    if (word.icon) el.append(this.iconElement(word.icon, "glyph__icon"));
    const text = document.createElement("span");
    text.className = "glyph__text";
    text.textContent = word.text;
    text.style.setProperty("--rot", `${word.rotate.toFixed(2)}deg`);
    el.append(text);
    this.stack?.append(el);
    const row: Row = { el, seen: 0, values: {} };
    this.rows.set(word.key, row);
    return row;
  }

  private writeRow(row: Row, word: GlyphWord): void {
    const y = (word.y + word.rise) * this.base;
    const set = (name: string, value: string, apply: (v: string) => void) => {
      if (row.values[name] !== value) {
        apply(value);
        row.values[name] = value;
      }
    };
    set("transform", `translate(-50%, ${y.toFixed(1)}px)`, (v) => (row.el.style.transform = v));
    set("opacity", word.opacity.toFixed(3), (v) => (row.el.style.opacity = v));
    set("box", word.box.toFixed(2), (v) => row.el.style.setProperty("--box", v));
    set("dim", word.dim.toFixed(2), (v) => row.el.style.setProperty("--dim", v));
  }

  /** The faint giant icon behind the stack; rebuilt when its word changes. */
  private setGhost(icon: IconId | null, key: number, opacity: number): void {
    const ghost = this.ghost;
    if (!ghost) return;
    if (icon && key !== this.ghostKey) {
      ghost.replaceChildren(this.iconElement(icon, "glyph__ghost-icon"));
      this.ghostKey = key;
    }
    this.write(ghost, "opacity", opacity.toFixed(4));
  }

  private iconElement(icon: IconId, className: string): Element {
    return iconElement(icon, this.ctx?.iconStyle ?? "glyph", className);
  }

  private fillCard(hasLyrics: boolean): void {
    const card = this.card;
    if (!card) return;
    card.replaceChildren();
    delete this.last["card:opacity"];
    const meta = this.meta;
    if (!meta || meta.demo || (!hasLyrics && !meta.message)) return;
    const title = div("glyph__card-title");
    const titleText = document.createElement("span");
    titleText.textContent = meta.title;
    title.append(titleText);
    card.append(title);
    if (meta.artist) card.append(textDiv("glyph__card-artist", meta.artist));
    if (!hasLyrics && meta.message) {
      card.append(textDiv("glyph__card-message", meta.message.title));
      if (meta.message.hint) card.append(textDiv("glyph__card-hint", meta.message.hint));
    }
  }

  private clearRows(): void {
    for (const row of this.rows.values()) row.el.remove();
    this.rows.clear();
  }

  private write(el: HTMLElement | null, prop: "opacity", value: string): void {
    if (!el) return;
    const key = `${el.className}:${prop}`;
    if (this.last[key] === value) return;
    el.style.opacity = value;
    this.last[key] = value;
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
