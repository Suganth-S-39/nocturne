// Terminal (PROMPT.md §10.5), the DOM half: the line being typed (tokens in
// the code colours, then the red block cursor) with up to three earlier lines
// above it, dimmer and blurrier with depth. Everything comes from
// terminalFrame(t).
//
// Long lines soft-wrap like a real terminal (wrapTokens): each line is a block
// of rows, centred as a block, so typing grows rightwards and downwards from
// a fixed start instead of re-centring every keystroke. Blocks stack by their
// real height, so a two-row line pushes the history up properly. A line with
// so many rows it would pass the bottom edge lifts the whole stack, in step
// with the history's slide as that line arrives.
//
// Terminal Glyph is this scene with `glyph` on: icons two columns wide before
// their words (Phosphor in code-highlight colours, or colour emoji), and
// every third line a grey `// comment`.

import { clamp } from "../../engine/easing";
import { hash32 } from "../../engine/hash";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import { iconElement } from "../../glyph/iconElement";
import type { IconId } from "../../glyph/icons";
import type { Line, LyricsDoc } from "../../lyrics/types";
import { DEFAULT_TEXT_TOKENS, TERMINAL_ICON_COLOURS, TERMINAL_TOKENS } from "../../theme/palettes";
import {
  codeLines,
  rowLength,
  terminalFrame,
  wrapTokens,
  type CodeLine,
  type CodeToken,
  type TerminalFrame,
} from "./layout";
import "./terminal.css";

const BASE_RATIO = 0.056;
const ANCHOR_Y = 0.56;
/** Earlier lines are this much smaller than the one being typed. */
const HISTORY_SCALE = 0.82;
/** Line height (CSS) and the gap between lines, in each block's own em. */
const LINE_HEIGHT = 1.2;
const GAP = 0.35;
/** Lines may use this share of the window's width before wrapping. */
const MAX_WIDTH = 0.86;
/** Cascadia Code's character width, in em (a touch generous, so never wider). */
const CHAR_EM = 0.6;
/** The typed line stays this far (share of the height) from the bottom and top. */
const BOTTOM_MARGIN = 0.07;
const TOP_MARGIN = 0.1;
/** By depth 0 (typing), 1, 2, 3 and gone. */
const OPACITY = [1, 0.7, 0.35, 0.15, 0];
const BLUR_PX = [0, 0, 1.5, 3, 4];

interface Block {
  el: HTMLDivElement;
  seen: number;
  /** Height in base sizes. */
  height: number;
  values: Record<string, string>;
}

/** Piecewise-linear lookup in a by-depth table. */
function byDepth(table: number[], depth: number): number {
  const d = clamp(depth, 0, table.length - 1);
  const i = Math.floor(d);
  const f = d - i;
  return i + 1 < table.length ? table[i] * (1 - f) + table[i + 1] * f : table[i];
}

/** A code-highlight colour per icon, so the same icon always matches. */
function iconColour(icon: IconId): string {
  let h = 0;
  for (let i = 0; i < icon.length; i++) h = (h * 31 + icon.charCodeAt(i)) >>> 0;
  return TERMINAL_ICON_COLOURS[hash32(h) % TERMINAL_ICON_COLOURS.length];
}

export class TerminalScene implements Scene {
  /** Terminal Glyph: icons before words and comment lines. */
  private readonly glyph: boolean;
  private ctx: SceneContext | null = null;
  private view: HTMLDivElement | null = null;
  private stack: HTMLDivElement | null = null;
  private current: HTMLDivElement | null = null;
  private cursor: HTMLSpanElement | null = null;
  private lines: Line[] = [];
  private codes: (CodeLine | null)[] = [];
  private meta: TrackMeta | null = null;
  private hasLyrics = false;
  private readonly blocks = new Map<number, Block>();
  private frameId = 0;
  private width = 0;
  private height = 0;
  private base = 32;
  /** Characters per row for the typed line and for history lines. */
  private cols = 60;
  private historyCols = 70;
  /** Rows each line takes while it's typed, at the current width. */
  private rowCounts: number[] = [];
  private shown = "";
  private cursorShown = "";
  private stackShown = "";

  constructor(readonly id: "terminal" | "terminalGlyph" = "terminal") {
    this.glyph = id === "terminalGlyph";
  }

  mount(root: HTMLElement, ctx: SceneContext): void {
    this.ctx = ctx;
    const view = div("term");
    const stack = div("term__stack");
    const current = div("term__block is-current");
    const cursor = document.createElement("span");
    cursor.className = "term__cursor";
    stack.append(current);
    view.append(stack);
    root.append(view);
    Object.assign(this, { view, stack, current, cursor });
    this.setTheme(ctx.theme);
    this.setOptions(ctx);
  }

  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void {
    this.clearBlocks();
    this.lines = doc?.lines ?? [];
    this.codes = codeLines(this.lines, { glyph: this.glyph });
    this.countRows();
    this.meta = meta;
    this.hasLyrics = doc !== null;
    this.shown = "";
  }

  update(tMs: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.current || this.width === 0) return;
    if (!this.hasLyrics) {
      this.showComments(this.meta?.message ? "message" : "blank", tMs);
      return;
    }
    const frame = terminalFrame(this.lines, this.codes, tMs, {
      showIntro: this.meta !== null && !this.meta.demo,
      reducedMotion: ctx.reducedMotion,
    });
    if (frame.intro > 0) {
      this.showComments("intro", tMs);
      return;
    }

    // The line being typed, rebuilt only when another character appears.
    const key = frame.current ? `${frame.current.line}:${frame.typed}:${this.cols}` : "none";
    if (key !== this.shown) {
      this.clearComments();
      const rows = frame.current ? wrapTokens(frame.current.tokens, this.cols) : [[]];
      this.fillBlock(this.current, rows, frame.typed);
      this.current.classList.toggle("is-comment", frame.current?.comment === true);
      this.shown = key;
    }
    this.setCursor(frame.cursorOn);
    this.placeStack(this.liftFor(frame));

    // History blocks, keyed by line, stacked upwards by their heights. While a
    // new line arrives they are still one (old) line lower: `settle` < 1.
    this.frameId += 1;
    const settle = frame.settle;
    let top = 0;
    let firstStep = 0;
    frame.history.forEach(({ code, depth }, index) => {
      let block = this.blocks.get(code.line);
      if (!block) {
        const el = div(code.comment ? "term__block is-comment" : "term__block");
        const rows = wrapTokens(code.tokens, this.historyCols);
        this.fillBlock(el, rows, code.length, false);
        this.stack?.prepend(el);
        block = { el, seen: 0, height: rows.length * LINE_HEIGHT * HISTORY_SCALE, values: {} };
        this.blocks.set(code.line, block);
      }
      block.seen = this.frameId;
      const step = block.height + GAP * HISTORY_SCALE;
      if (index === 0) firstStep = step;
      top -= step;
      this.place(block, top + (1 - settle) * firstStep, depth);
    });
    for (const [line, block] of this.blocks) {
      if (block.seen !== this.frameId) {
        block.el.remove();
        this.blocks.delete(line);
      }
    }
  }

  setTheme(tokens: ThemeTokens): void {
    const style = this.view?.style;
    if (this.ctx) this.ctx = { ...this.ctx, theme: tokens };
    if (!style) return;
    // Your Lyrics colour, if you've set one, replaces the code colour.
    const custom = tokens.text.primary !== DEFAULT_TEXT_TOKENS.primary;
    style.setProperty("--term-fg", custom ? tokens.text.primary : TERMINAL_TOKENS.fg);
    style.setProperty("--term-punct", TERMINAL_TOKENS.punct);
    style.setProperty("--term-comment", TERMINAL_TOKENS.comment);
    style.setProperty("--term-cursor", TERMINAL_TOKENS.cursor);
  }

  setOptions(options: SceneOptions): void {
    if (!this.ctx) return;
    this.ctx = { ...this.ctx, ...options };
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
    this.blocks.clear();
    this.view = this.stack = this.current = null;
    this.ctx = null;
  }

  private layout(): void {
    const ctx = this.ctx;
    if (!ctx || !this.stack || this.width === 0) return;
    this.base =
      clamp(BASE_RATIO * Math.min(this.height, this.width * 0.62), 16, 72) * ctx.sizeScale;
    const room = this.width * MAX_WIDTH;
    this.cols = Math.max(12, Math.floor(room / (this.base * CHAR_EM)) - 1);
    this.historyCols = Math.max(12, Math.floor(room / (this.base * HISTORY_SCALE * CHAR_EM)));
    this.countRows();
    this.stack.style.fontSize = `${this.base.toFixed(2)}px`;
    this.placeStack(0);
    // Wrapping depends on the width: rebuild everything.
    this.clearBlocks();
    this.shown = "";
  }

  private countRows(): void {
    this.rowCounts = this.codes.map((code) =>
      code ? wrapTokens(code.tokens, this.cols).length : 1,
    );
  }

  /**
   * How far (px) the stack moves up so the typed line's last row stays above
   * the bottom margin. It changes only as a line arrives, easing from the
   * line before's lift with the history's slide (`settle`).
   */
  private liftFor(frame: TerminalFrame): number {
    const current = frame.current;
    if (!current) return 0;
    // Before this line, the typed line was the one just before it (or empty,
    // one row, when that was a break).
    const before = this.codes[current.line - 1] ? this.rowCounts[current.line - 1] : 1;
    const from = this.liftForRows(before);
    const to = this.liftForRows(this.rowCounts[current.line] ?? 1);
    return from + (to - from) * frame.settle;
  }

  private liftForRows(rows: number): number {
    const bottom = this.height * ANCHOR_Y + rows * LINE_HEIGHT * this.base;
    // Never past the top margin: a line taller than the window keeps its start.
    return clamp(
      bottom - this.height * (1 - BOTTOM_MARGIN),
      0,
      this.height * (ANCHOR_Y - TOP_MARGIN),
    );
  }

  private placeStack(lift: number): void {
    const y = this.height * ANCHOR_Y - lift;
    const value = `translate(${(this.width / 2).toFixed(1)}px, ${y.toFixed(1)}px)`;
    if (this.stack && value !== this.stackShown) {
      this.stack.style.transform = value;
      this.stackShown = value;
    }
  }

  /**
   * Writes rows of tokens into a block, the first `typed` characters only,
   * with the cursor after the last one (typed lines). The block is as wide
   * as its widest row and centred on that.
   */
  private fillBlock(el: HTMLElement, rows: CodeToken[][], typed: number, cursor = true): void {
    let left = typed;
    const rowEls = rows.map((row) => {
      const rowEl = div("term__row");
      for (const token of row) {
        if (left <= 0) break;
        // An icon appears with its word's first character.
        if (token.icon) rowEl.append(this.iconCell(token.icon));
        const span = document.createElement("span");
        span.className = `term__${token.kind}`;
        span.textContent = token.text.slice(0, left);
        left -= span.textContent.length;
        rowEl.append(span);
      }
      return rowEl;
    });
    if (cursor && this.cursor) {
      // After the last typed character (or at the start of the first row).
      const last = [...rowEls].reverse().find((r) => r.childNodes.length > 0) ?? rowEls[0];
      last.append(this.cursor);
    }
    el.replaceChildren(...rowEls);
    const widest = Math.max(1, ...rows.map(rowLength)) + (cursor ? 1 : 0);
    el.style.setProperty("--cols", String(widest));
  }

  /** Terminal Glyph: a two-column cell holding a word's icon. */
  private iconCell(icon: IconId): HTMLSpanElement {
    const cell = document.createElement("span");
    cell.className = "term__icon";
    cell.style.color = iconColour(icon);
    cell.append(iconElement(icon, this.ctx?.iconStyle ?? "glyph", "term__icon-art"));
    return cell;
  }

  private place(block: Block, top: number, depth: number): void {
    const set = (name: string, value: string, apply: (v: string) => void) => {
      if (block.values[name] !== value) {
        apply(value);
        block.values[name] = value;
      }
    };
    // `top` is in base sizes; the block's own em is HISTORY_SCALE smaller.
    set("y", `${(top / HISTORY_SCALE).toFixed(3)}em`, (v) => block.el.style.setProperty("--y", v));
    set("opacity", byDepth(OPACITY, depth).toFixed(3), (v) => (block.el.style.opacity = v));
    set("blur", byDepth(BLUR_PX, depth).toFixed(2), (v) =>
      block.el.style.setProperty("filter", Number(v) > 0.05 ? `blur(${v}px)` : "none"),
    );
  }

  private setCursor(on: boolean): void {
    const value = on ? "1" : "0";
    if (this.cursor && value !== this.cursorShown) {
      this.cursor.style.opacity = value;
      this.cursorShown = value;
    }
  }

  /** Title / message as code comments above the cursor, which blinks. */
  private showComments(kind: "intro" | "message" | "blank", tMs: number): void {
    if (!this.current) return;
    this.placeStack(0);
    const meta = this.meta;
    const key = `comments:${kind}:${meta?.title ?? ""}:${this.cols}`;
    if (key !== this.shown) {
      this.clearBlocks();
      const comments: string[] = [];
      if (meta && kind !== "blank") {
        comments.push(`// ${meta.title}`);
        if (meta.artist) comments.push(`// ${meta.artist}`);
        if (kind === "message" && meta.message) {
          comments.push(`// ${meta.message.title}`);
          if (meta.message.hint) comments.push(`// ${meta.message.hint}`);
        }
      }
      let top = 0;
      for (let i = comments.length - 1; i >= 0; i--) {
        const el = div("term__block is-comment");
        const rows = wrapTokens([{ text: comments[i], kind: "comment" }], this.historyCols);
        this.fillBlock(el, rows, comments[i].length, false);
        top -= rows.length * LINE_HEIGHT * HISTORY_SCALE + GAP * HISTORY_SCALE * 0.4;
        el.style.setProperty("--y", `${(top / HISTORY_SCALE).toFixed(3)}em`);
        el.style.opacity = "0.85";
        this.stack?.prepend(el);
        this.blocks.set(-1 - i, { el, seen: Infinity, height: 0, values: {} });
      }
      this.fillBlock(this.current, [[]], 0);
      this.shown = key;
    }
    this.setCursor(this.ctx?.reducedMotion === true || Math.floor(tMs / 530) % 2 === 0);
  }

  private clearComments(): void {
    for (const [line, block] of this.blocks) {
      if (line < 0) {
        block.el.remove();
        this.blocks.delete(line);
      }
    }
  }

  private clearBlocks(): void {
    for (const block of this.blocks.values()) block.el.remove();
    this.blocks.clear();
  }
}

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}
