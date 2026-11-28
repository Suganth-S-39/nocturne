// Stand-in for the styles that aren't built yet (they arrive in Phase 5): the
// line being sung, centred, its words lighting up as they're sung, with the
// next line below. It follows the same rules as a real scene (everything
// derives from `t`, every state is handled), so style switching, the
// cross-fade and the palette blend can be tried with any style id.

import { locate } from "../../lyrics/timing";
import type { Line, LyricsDoc } from "../../lyrics/types";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import type { StyleId } from "../ids";
import "./basic.css";

export class BasicScene implements Scene {
  private view: HTMLDivElement | null = null;
  private card: HTMLDivElement | null = null;
  private current: HTMLDivElement | null = null;
  private next: HTMLDivElement | null = null;
  private doc: LyricsDoc | null = null;
  private meta: TrackMeta | null = null;
  private words: HTMLSpanElement[] = [];
  private shownLine = -2;
  private shownWord = -2;

  constructor(readonly id: StyleId) {}

  mount(root: HTMLElement, ctx: SceneContext): void {
    const view = div("basic");
    const card = div("basic__card");
    const current = div("basic__line");
    const next = div("basic__next");
    view.append(card, current, next);
    root.append(view);
    Object.assign(this, { view, card, current, next });
    this.setTheme(ctx.theme);
    this.setOptions(ctx);
  }

  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void {
    this.doc = doc;
    this.meta = meta;
    this.shownLine = -2;
    this.shownWord = -2;
    const card = this.card;
    if (!card) return;
    card.replaceChildren();
    if (!meta || meta.demo) return;
    card.append(textDiv("basic__title", meta.title), textDiv("basic__artist", meta.artist));
    if (!doc && meta.message) {
      card.append(textDiv("basic__message", meta.message.title));
      if (meta.message.hint) card.append(textDiv("basic__hint", meta.message.hint));
    }
  }

  update(tMs: number): void {
    if (!this.view) return;
    const doc = this.doc;
    if (!doc) {
      this.view.dataset.state = this.meta?.message ? "message" : "blank";
      this.showLine(-1, null);
      return;
    }
    const at = locate(doc.lines, tMs);
    this.view.dataset.state = at.line < 0 ? "intro" : "lyrics";
    this.showLine(at.line, doc);
    if (at.word !== this.shownWord) {
      this.words.forEach((word, j) => {
        word.classList.toggle("is-sung", j < at.word);
        word.classList.toggle("is-current", j === at.word);
      });
      this.shownWord = at.word;
    }
  }

  setTheme(tokens: ThemeTokens): void {
    const style = this.view?.style;
    if (!style) return;
    style.setProperty("--basic-primary", tokens.text.primary);
    style.setProperty("--basic-secondary", tokens.text.secondary);
    style.setProperty("--basic-label", tokens.text.highlightBg);
    style.setProperty("--basic-ink", tokens.labelInk);
  }

  setOptions(options: SceneOptions): void {
    const style = this.view?.style;
    if (!style) return;
    style.setProperty("--basic-font", options.fontFamily);
    style.setProperty("--basic-scale", String(options.sizeScale));
  }

  setPaused(): void {}

  resize(): void {}

  unmount(): void {
    this.view?.remove();
    this.view = this.card = this.current = this.next = null;
    this.words = [];
  }

  private showLine(index: number, doc: LyricsDoc | null): void {
    if (index === this.shownLine || !this.current || !this.next) return;
    this.shownLine = index;
    this.shownWord = -2;
    const line = doc?.lines[index];
    this.words = line ? fillLine(this.current, line) : [];
    if (!line) this.current.replaceChildren();
    const upcoming = doc?.lines[index + 1];
    this.next.textContent = upcoming?.kind === "lyric" ? upcoming.text : "";
  }
}

/** Renders a line's words as spans (♪ for a break); returns the word spans. */
function fillLine(target: HTMLElement, line: Line): HTMLSpanElement[] {
  if (line.kind === "gap") {
    target.replaceChildren(textDiv("basic__break", "♪"));
    return [];
  }
  const spans = line.words.map((word) => {
    const span = document.createElement("span");
    span.className = "basic__word";
    span.textContent = word.text;
    return span;
  });
  const parts: (HTMLSpanElement | string)[] = [];
  spans.forEach((span, j) => {
    parts.push(span);
    if (line.words[j].spaceAfter) parts.push(" ");
  });
  target.replaceChildren(...parts);
  return spans;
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
