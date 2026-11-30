// Lens (PROMPT.md §10.2), the drawing half. layout.ts decides which words are
// in the stack; this draws that stack once per word into a texture (Canvas
// 2D, so the lyric font and its script fallbacks just work) and shows it
// through a WebGL "lens" centred on the word being sung: the middle swells
// and curves, the neighbours squash toward the rim. The scroll after each
// word and the lens pulse are shader uniforms, so most frames only redraw one
// quad, and a settled stack draws nothing at all.
//
// Lens Glyph (PROMPT.md §10.4) is the same scene with Glyph's touches drawn
// into the texture: icons beside words that have one (right of the current
// word, left of the others) and the current word in a white tape box, all
// seen through the lens.

import { FULLSCREEN_VERTEX } from "../../engine/background/shaders";
import { clamp } from "../../engine/easing";
import { randomIn } from "../../engine/hash";
import { linkProgram, type Program } from "../../engine/gl";
import type { Scene, SceneContext, SceneOptions, ThemeTokens, TrackMeta } from "../../engine/scene";
import { iconEmoji, iconPaths, type IconId } from "../../glyph/icons";
import type { LyricsDoc } from "../../lyrics/types";
import { DEFAULT_TEXT_TOKENS } from "../../theme/palettes";
import { wordIcons } from "../glyph/layout";
import { prepareWords, type WordTrack } from "../wordTrack";
import { BASE_STRENGTH, lensFrame, slotsKey, type LensSlot } from "./layout";

/** Magnifies the middle of the stack: 1 / (1 − strength) at the centre. */
const LENS_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_text;
uniform float u_aspect;   // width / height
uniform float u_radius;   // lens radius, in screen heights
uniform float u_strength;
uniform float u_scroll;   // the stack's shift, in uv units (+ = lower)
uniform float u_alpha;
void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 p = (uv - 0.5) * vec2(u_aspect, 1.0);
  float r = length(p) / u_radius;
  if (r < 1.0) p *= 1.0 - u_strength * (1.0 - r * r);
  vec2 src = 0.5 + p / vec2(u_aspect, 1.0);
  src.y -= u_scroll;
  if (src.x < 0.0 || src.x > 1.0 || src.y < 0.0 || src.y > 1.0) {
    outColor = vec4(0.0);
    return;
  }
  outColor = texture(u_text, src) * u_alpha;
}
`;

const UNIFORMS = ["u_text", "u_aspect", "u_radius", "u_strength", "u_scroll", "u_alpha"] as const;
const FONT_WEIGHT = 650;
/** Base font size as a share of the stage (like Drift Wall). */
const BASE_RATIO = 0.075;
/** Row pitch, in base sizes: tight, the words nearly touch. */
const ROW = 1.02;
const CURRENT_SCALE = 0.98;
const NEIGHBOUR_SCALE = 0.86;
/** Neighbours fade with distance from the middle. */
const ALPHA_BY_DISTANCE = [1, 0.85, 0.5, 0.25];
const LENS_RADIUS = 0.36;
/** Extra texture resolution, so the magnified middle stays sharp. */
const TEXTURE_SCALE = 1.6;
const MAX_TEXTURE = 4096;

type Mode = "words" | "intro" | "message" | "interlude" | "blank";

export class LensScene implements Scene {
  private ctx: SceneContext | null = null;
  /** Lens Glyph: icons and the tape box. */
  private readonly glyph: boolean;
  private icons: (IconId | null)[] = [];
  private readonly shapes = new Map<IconId, Path2D[]>();
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: Program<(typeof UNIFORMS)[number]> | null = null;
  private texture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private readonly paper = document.createElement("canvas");
  private track: WordTrack | null = null;
  private meta: TrackMeta | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private base = 40;
  /** Bumped by anything that changes how the texture looks. */
  private version = 0;
  private drawn = "";
  private lastDraw = "";

  constructor(readonly id: "lens" | "lensGlyph" = "lens") {
    this.glyph = id === "lensGlyph";
  }

  mount(root: HTMLElement, ctx: SceneContext): void {
    this.ctx = ctx;
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
    root.append(canvas);
    this.canvas = canvas;
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
    this.initGl();
  }

  setLyrics(doc: LyricsDoc | null, meta: TrackMeta | null): void {
    this.track = doc ? prepareWords(doc.lines) : null;
    this.icons = this.glyph && this.track ? wordIcons(this.track) : [];
    this.meta = meta;
    this.drawn = "";
  }

  update(tMs: number): void {
    const gl = this.gl;
    if (!gl || !this.ctx || this.width === 0) return;
    let mode: Mode = "blank";
    let alpha = 0;
    let slots: LensSlot[] = [];
    let scroll = 0;
    let strength = BASE_STRENGTH;
    let key = "";
    if (!this.track) {
      if (this.meta?.message) {
        mode = "message";
        alpha = 1;
      }
    } else {
      const frame = lensFrame(this.track, tMs, {
        showIntro: this.meta !== null && !this.meta.demo,
        reducedMotion: this.ctx.reducedMotion,
      });
      if (frame.current < 0) {
        if (frame.intro > 0) {
          mode = "intro";
          alpha = frame.intro;
        }
      } else if (frame.words > 0.01) {
        mode = "words";
        alpha = frame.words;
        slots = frame.slots;
        scroll = frame.scroll;
        strength = frame.strength;
        key = slotsKey(frame);
      } else if (frame.interlude > 0.001) {
        mode = "interlude";
        alpha = frame.interlude;
      }
    }
    const content = `${this.version}|${mode}|${key}`;
    if (content !== this.drawn) {
      this.paint(mode, slots);
      this.drawn = content;
      this.lastDraw = "";
    }
    const rowUv = (this.base * ROW) / this.height;
    const state = `${content}|${scroll.toFixed(4)}|${strength.toFixed(4)}|${alpha.toFixed(3)}`;
    if (state === this.lastDraw) return;
    this.lastDraw = state;
    this.draw(scroll * rowUv, strength, alpha);
  }

  setTheme(tokens: ThemeTokens): void {
    if (this.ctx) this.ctx = { ...this.ctx, theme: tokens };
    this.version += 1;
  }

  setOptions(options: SceneOptions): void {
    if (!this.ctx) return;
    this.ctx = { ...this.ctx, ...options };
    this.layout();
  }

  setPaused(): void {}

  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    if (this.canvas) {
      this.canvas.width = Math.max(1, Math.round(width * dpr));
      this.canvas.height = Math.max(1, Math.round(height * dpr));
    }
    this.layout();
  }

  unmount(): void {
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas?.removeEventListener("webglcontextlost", this.onLost);
    this.canvas?.removeEventListener("webglcontextrestored", this.onRestored);
    this.canvas?.remove();
    this.canvas = null;
    this.gl = null;
    this.ctx = null;
  }

  private layout(): void {
    const ctx = this.ctx;
    if (!ctx || this.width === 0) return;
    this.base =
      clamp(BASE_RATIO * Math.min(this.height, this.width * 0.62), 20, 110) * ctx.sizeScale;
    const scale = Math.min(
      this.dpr * TEXTURE_SCALE,
      MAX_TEXTURE / Math.max(this.width, this.height),
    );
    this.paper.width = Math.max(1, Math.round(this.width * scale));
    this.paper.height = Math.max(1, Math.round(this.height * scale));
    this.version += 1;
  }

  /** Draws the stack (or the title card, message, ♪) into the texture. */
  private paint(mode: Mode, slots: LensSlot[]): void {
    const ctx = this.ctx;
    const gl = this.gl;
    const pen = this.paper.getContext("2d");
    if (!ctx || !gl || !pen) return;
    const { width, height } = this.paper;
    const scale = width / this.width;
    const theme = ctx.theme.text;
    const row = this.base * ROW * scale;
    const middle = height / 2;
    pen.clearRect(0, 0, width, height);
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.shadowColor = "rgba(0, 0, 0, 0.35)";
    pen.shadowBlur = 24 * scale;
    pen.shadowOffsetY = 2 * scale;

    const write = (text: string, offset: number, size: number, color: string, alpha = 1) => {
      // The middle is magnified up to ~2×, so it gets less room.
      const room = width * (offset === 0 ? 0.42 : 0.78);
      let px = this.base * size * scale;
      pen.font = `${FONT_WEIGHT} ${px}px ${ctx.fontFamily}`;
      const measured = pen.measureText(text).width;
      if (measured > room) {
        px *= room / measured;
        pen.font = `${FONT_WEIGHT} ${px}px ${ctx.fontFamily}`;
      }
      pen.globalAlpha = alpha;
      pen.fillStyle = color;
      pen.fillText(text, width / 2, middle + offset * row);
    };

    const meta = this.meta;
    if (mode === "words" && this.glyph) {
      for (const slot of slots) this.paintGlyphWord(pen, slot, scale, row, middle);
    } else if (mode === "words") {
      for (const slot of slots) {
        const current = slot.role === "current";
        const distance = Math.min(3, Math.abs(slot.offset));
        write(
          slot.text,
          slot.offset,
          current ? CURRENT_SCALE : NEIGHBOUR_SCALE,
          current ? theme.primary : theme.secondary,
          ALPHA_BY_DISTANCE[distance],
        );
      }
    } else if ((mode === "intro" || mode === "message") && meta) {
      write(meta.title, 0, CURRENT_SCALE * 0.9, theme.primary);
      if (meta.artist) write(meta.artist, 1, NEIGHBOUR_SCALE * 0.75, theme.secondary);
      if (mode === "message" && meta.message) {
        write(meta.message.title, 2, NEIGHBOUR_SCALE * 0.6, theme.primary, 0.9);
        if (meta.message.hint)
          write(meta.message.hint, 2.6, NEIGHBOUR_SCALE * 0.42, theme.secondary);
      }
    } else if (mode === "interlude") {
      write("♪", 0, CURRENT_SCALE, theme.primary);
    }
    pen.globalAlpha = 1;

    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.paper);
  }

  private draw(scroll: number, strength: number, alpha: number): void {
    const gl = this.gl;
    const program = this.program;
    const canvas = this.canvas;
    if (!gl || !program || !canvas) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (alpha <= 0.001) return;
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    const u = program.u;
    gl.uniform1i(u.u_text, 0);
    gl.uniform1f(u.u_aspect, this.width / this.height);
    gl.uniform1f(u.u_radius, LENS_RADIUS);
    gl.uniform1f(u.u_strength, this.ctx?.reducedMotion ? BASE_STRENGTH : strength);
    gl.uniform1f(u.u_scroll, scroll);
    gl.uniform1f(u.u_alpha, alpha);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Lens Glyph: one word with its icon, the current one in the tape box. */
  private paintGlyphWord(
    pen: CanvasRenderingContext2D,
    slot: LensSlot,
    scale: number,
    row: number,
    middle: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const theme = ctx.theme;
    const current = slot.role === "current";
    const icon = this.icons[slot.key] ?? null;
    const distance = Math.min(3, Math.abs(slot.offset));
    const centre = this.paper.width / 2;
    const y = middle + slot.offset * row;
    let px = this.base * (current ? CURRENT_SCALE : NEIGHBOUR_SCALE) * scale;
    const iconRoom = icon ? 1.25 : 0; // the icon and its gap, in font sizes
    const room = this.paper.width * (current ? 0.42 : 0.78);
    pen.font = `${FONT_WEIGHT} ${px}px ${ctx.fontFamily}`;
    let width = pen.measureText(slot.text).width;
    if (width + iconRoom * px > room) {
      px *= room / (width + iconRoom * px);
      pen.font = `${FONT_WEIGHT} ${px}px ${ctx.fontFamily}`;
      width = pen.measureText(slot.text).width;
    }
    pen.globalAlpha = ALPHA_BY_DISTANCE[distance];
    const pad = 0.18 * px;
    if (current) {
      // The tape box: solid white (or your Tape label colour), tilted, leaning.
      const box =
        theme.text.highlightBg === DEFAULT_TEXT_TOKENS.highlightBg
          ? "#FFFFFF"
          : theme.text.highlightBg;
      pen.save();
      pen.shadowColor = "transparent";
      pen.translate(centre, y);
      pen.rotate((randomIn(slot.key, 5, -2, 2) * Math.PI) / 180);
      pen.transform(1, 0, Math.tan((-6 * Math.PI) / 180), 1, 0, 0);
      pen.fillStyle = box;
      pen.fillRect(-width / 2 - pad, -0.58 * px, width + 2 * pad, 1.16 * px);
      pen.restore();
      pen.save();
      pen.shadowColor = "transparent";
      pen.fillStyle = theme.labelInk;
      pen.fillText(slot.text, centre, y);
      pen.restore();
    } else {
      pen.fillStyle = theme.text.secondary;
      pen.fillText(slot.text, centre, y);
    }
    if (icon) {
      const size = 0.9 * px;
      const gap = 0.3 * px;
      const x = current ? centre + width / 2 + pad + gap : centre - width / 2 - gap - size;
      this.paintIcon(pen, icon, x, y, size, current ? theme.text.primary : theme.text.secondary);
    }
    pen.globalAlpha = 1;
  }

  private paintIcon(
    pen: CanvasRenderingContext2D,
    icon: IconId,
    x: number,
    y: number,
    size: number,
    color: string,
  ): void {
    pen.save();
    if (this.ctx?.iconStyle === "emoji") {
      pen.font = `${size}px "Segoe UI Emoji", sans-serif`;
      pen.textAlign = "left";
      pen.fillText(iconEmoji(icon), x, y);
    } else {
      let shapes = this.shapes.get(icon);
      if (!shapes) {
        shapes = iconPaths(icon).map((d) => new Path2D(d));
        this.shapes.set(icon, shapes);
      }
      pen.translate(x, y - size / 2);
      pen.scale(size / 256, size / 256);
      pen.fillStyle = color;
      for (const shape of shapes) pen.fill(shape);
    }
    pen.restore();
  }

  private initGl(): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) return;
    try {
      this.program = linkProgram(gl, FULLSCREEN_VERTEX, LENS_FRAGMENT, UNIFORMS);
      this.vao = gl.createVertexArray();
      this.texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.gl = gl;
      this.version += 1;
    } catch (error) {
      console.error("Lens style unavailable:", error);
    }
  }

  private readonly onLost = (event: Event): void => {
    event.preventDefault();
    this.gl = null;
  };

  private readonly onRestored = (): void => {
    this.initGl();
    this.drawn = "";
  };
}
