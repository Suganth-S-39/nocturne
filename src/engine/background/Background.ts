// Animated background (PROMPT.md §8.2): the palette as a soft, slowly
// drifting gradient with film grain, a vignette and a darker bottom, drawn
// with WebGL2.
//
// The gradient is smooth, so it renders at half resolution into a texture; a
// full-resolution pass scales it up and adds the grain (one device pixel per
// grain, which has to stay sharp). The whole background redraws at 24 fps,
// the grain's rate, whatever the screen's refresh rate, and stops redrawing
// while frozen (paused, or reduced motion): the grain then holds still like
// a paused film frame. Palette changes blend over ~800 ms. The "Album art"
// background swaps the blobs for the cover, blurred and dimmed, cross-fading
// from one song's cover to the next. Without WebGL2,
// or while the GPU recovers from a reset, the canvas hides and the stage's
// CSS gradient shows instead.

import { easeInOut, progress } from "../easing";
import { mixShaderPalettes, shaderPalette, type ShaderPalette } from "../../theme/color";
import type { Palette } from "../../theme/palettes";
import { COMPOSITE_FRAGMENT, FULLSCREEN_VERTEX, GRADIENT_FRAGMENT } from "./shaders";

const GRAIN_FPS = 24;
/** The gradient's resolution relative to the screen's. */
const GRADIENT_SCALE = 0.5;
export const PALETTE_TRANSITION_MS = 800;
const BRIGHTNESS_TRANSITION_MS = 500;
/** Longest frame-to-frame step the drift clock takes (e.g. after a hidden window). */
const MAX_STEP_MS = 250;

/** Tunable look: grain strength, edge darkening, bottom fade (all 0..1-ish). */
export interface BackgroundLook {
  grain: number;
  vignette: number;
  bottomFade: number;
}

export const DEFAULT_LOOK: BackgroundLook = { grain: 0.095, vignette: 0.45, bottomFade: 0.7 };

const GRADIENT_UNIFORMS = [
  "u_aspect",
  "u_time",
  "u_base",
  "u_deep",
  "u_mid",
  "u_glow",
  "u_deepAt",
  "u_midAt",
  "u_glowAt",
  "u_art0",
  "u_art1",
  "u_artBlend",
  "u_artAmount",
  "u_artDim",
] as const;
const COMPOSITE_UNIFORMS = [
  "u_gradient",
  "u_frame",
  "u_grain",
  "u_vignette",
  "u_bottomFade",
  "u_brightness",
] as const;

type Uniforms<K extends string> = Record<K, WebGLUniformLocation | null>;

interface Pass<K extends string> {
  program: WebGLProgram;
  u: Uniforms<K>;
}

interface Gpu {
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  gradient: Pass<(typeof GRADIENT_UNIFORMS)[number]>;
  composite: Pass<(typeof COMPOSITE_UNIFORMS)[number]>;
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  textureWidth: number;
  textureHeight: number;
  /** Album covers: the previous one, and the one showing now. */
  covers: [WebGLTexture, WebGLTexture];
}

/** A cover for the "Album art" background and how much it's dimmed. */
interface Cover {
  image: TexImageSource;
  dim: number;
}

export class Background {
  readonly canvas: HTMLCanvasElement;
  private gpu: Gpu | null;
  private look: BackgroundLook = DEFAULT_LOOK;
  private from: ShaderPalette;
  private to: ShaderPalette;
  private transitionStart = -Infinity;
  private transitionMs = PALETTE_TRANSITION_MS;
  private brightnessFrom = 1;
  private brightnessTo = 1;
  private brightnessStart = -Infinity;
  private frozen = false;
  private driftSeconds = 0;
  private grainFrame = 0;
  private lastNow: number | null = null;
  private lastDraw = -Infinity;
  private dirty = true;
  /** The previous cover and the current one (same slot texture order). */
  private covers: [Cover | null, Cover | null] = [null, null];
  /** When the current cover started cross-fading in over the previous. */
  private coverStart = -Infinity;
  /** How much the cover replaces the blobs (0..1), and its fade. */
  private artFrom = 0;
  private artTo = 0;
  private artStart = -Infinity;

  constructor(palette: Palette) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "stage__background";
    this.from = this.to = shaderPalette(palette);
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    this.gpu = this.init();
    this.canvas.hidden = this.gpu === null;
  }

  /** Whether WebGL2 is drawing (otherwise the CSS gradient shows). */
  get ok(): boolean {
    return this.gpu !== null;
  }

  /** Moves to `palette`, blending over `durationMs` (0 = at once). */
  setPalette(palette: Palette, now: number, durationMs = PALETTE_TRANSITION_MS): void {
    this.from = durationMs > 0 ? this.paletteAt(now) : shaderPalette(palette);
    this.to = shaderPalette(palette);
    this.transitionStart = now;
    this.transitionMs = durationMs;
    this.dirty = true;
  }

  /**
   * The "Album art" background: `image` (a cover), dimmed by `dim` (linear
   * light) so the lyrics stay readable, in place of the blobs; `null` brings
   * the blobs back. A new cover cross-fades over the old one, and the switch
   * between cover and blobs fades too, over 800 ms.
   */
  setArt(image: TexImageSource | null, dim: number, now: number): void {
    const amount = this.artAmountAt(now);
    if (image) {
      const next: Cover = { image, dim };
      const showing = this.covers[1];
      if (showing && amount > 0) {
        this.covers = [showing, next];
        this.coverStart = now;
        // The current cover's texture becomes the previous one's.
        if (this.gpu) this.gpu.covers.reverse();
      } else {
        this.covers = [next, next];
        this.coverStart = -Infinity;
      }
      if (this.gpu) uploadCover(this.gpu.gl, this.gpu.covers[1], image);
    }
    this.artFrom = amount;
    this.artTo = image ? 1 : 0;
    this.artStart = now;
    this.dirty = true;
  }

  /** 1 = normal; lower dims (used while paused). Blends over 500 ms. */
  setBrightness(brightness: number, now: number): void {
    if (brightness === this.brightnessTo) return;
    this.brightnessFrom = this.brightnessAt(now);
    this.brightnessTo = brightness;
    this.brightnessStart = now;
  }

  /** Frozen: no drift and still grain (paused, or reduced motion). */
  setFrozen(frozen: boolean): void {
    this.frozen = frozen;
  }

  setLook(look: BackgroundLook): void {
    this.look = look;
    this.dirty = true;
  }

  /** Sets the drawing size in device pixels. */
  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (w === this.canvas.width && h === this.canvas.height) return;
    // Changing the size clears the canvas, so the next frame must redraw.
    this.canvas.width = w;
    this.canvas.height = h;
    if (this.gpu) allocateTexture(this.gpu, w, h);
    this.dirty = true;
  }

  /** True when nothing is pending: no redraw owed and no transition running. */
  isSettled(now: number): boolean {
    return !this.dirty && !this.transitioning(now);
  }

  private transitioning(now: number): boolean {
    return (
      now < this.transitionStart + this.transitionMs ||
      now < this.brightnessStart + BRIGHTNESS_TRANSITION_MS ||
      now < this.artStart + PALETTE_TRANSITION_MS ||
      now < this.coverStart + PALETTE_TRANSITION_MS
    );
  }

  /** Call every frame; draws only when something changed or the grain is due. */
  render(now: number): void {
    const step = this.lastNow === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    if (!this.frozen) this.driftSeconds += step / 1000;
    const gpu = this.gpu;
    if (!gpu) return;
    const transitioning = this.transitioning(now);
    const due = now - this.lastDraw >= 1000 / GRAIN_FPS - 2;
    if (!this.dirty && !(due && (transitioning || !this.frozen))) return;
    if (due && !this.frozen) this.grainFrame = (this.grainFrame + 1) % 0x7fffffff;
    this.lastDraw = now;
    this.dirty = false;
    this.draw(gpu, now);
  }

  destroy(): void {
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    // Free the GPU memory now instead of whenever the context is collected.
    this.gpu?.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.gpu = null;
    this.canvas.remove();
  }

  private paletteAt(now: number): ShaderPalette {
    const t = easeInOut(progress(now, this.transitionStart, this.transitionMs));
    return t >= 1 ? this.to : mixShaderPalettes(this.from, this.to, t);
  }

  private artAmountAt(now: number): number {
    const t = easeInOut(progress(now, this.artStart, PALETTE_TRANSITION_MS));
    return this.artFrom + (this.artTo - this.artFrom) * t;
  }

  private brightnessAt(now: number): number {
    const t = easeInOut(progress(now, this.brightnessStart, BRIGHTNESS_TRANSITION_MS));
    return this.brightnessFrom + (this.brightnessTo - this.brightnessFrom) * t;
  }

  private draw(gpu: Gpu, now: number): void {
    const { gl, gradient, composite } = gpu;
    const palette = this.paletteAt(now);
    gl.bindVertexArray(gpu.vao);

    gl.bindFramebuffer(gl.FRAMEBUFFER, gpu.framebuffer);
    gl.viewport(0, 0, gpu.textureWidth, gpu.textureHeight);
    gl.useProgram(gradient.program);
    const g = gradient.u;
    gl.uniform1f(g.u_aspect, this.canvas.width / this.canvas.height);
    gl.uniform1f(g.u_time, this.driftSeconds);
    gl.uniform3f(g.u_base, ...palette.base);
    gl.uniform3f(g.u_deep, ...palette.deep);
    gl.uniform3f(g.u_mid, ...palette.mid);
    gl.uniform3f(g.u_glow, ...palette.glow);
    gl.uniform2f(g.u_deepAt, ...palette.deepAt);
    gl.uniform2f(g.u_midAt, ...palette.midAt);
    gl.uniform2f(g.u_glowAt, ...palette.glowAt);
    // Covers on units 1 and 2: unit 0 holds the texture this pass draws into.
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gpu.covers[0]);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, gpu.covers[1]);
    gl.uniform1i(g.u_art0, 1);
    gl.uniform1i(g.u_art1, 2);
    gl.uniform1f(g.u_artBlend, easeInOut(progress(now, this.coverStart, PALETTE_TRANSITION_MS)));
    gl.uniform1f(g.u_artAmount, this.artAmountAt(now));
    gl.uniform2f(g.u_artDim, this.covers[0]?.dim ?? 1, this.covers[1]?.dim ?? 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(composite.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gpu.texture);
    const c = composite.u;
    gl.uniform1i(c.u_gradient, 0);
    gl.uniform1ui(c.u_frame, this.grainFrame);
    gl.uniform1f(c.u_grain, this.look.grain);
    // A lighter vignette over the cover, so its edges show too.
    gl.uniform1f(c.u_vignette, this.look.vignette * (1 - 0.4 * this.artAmountAt(now)));
    gl.uniform1f(c.u_bottomFade, this.look.bottomFade);
    gl.uniform1f(c.u_brightness, this.brightnessAt(now));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private init(): Gpu | null {
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "low-power",
    });
    if (!gl) return null;
    try {
      const gpu: Gpu = {
        gl,
        vao: gl.createVertexArray(),
        gradient: makePass(gl, GRADIENT_FRAGMENT, GRADIENT_UNIFORMS),
        composite: makePass(gl, COMPOSITE_FRAGMENT, COMPOSITE_UNIFORMS),
        texture: gl.createTexture(),
        framebuffer: gl.createFramebuffer(),
        textureWidth: 0,
        textureHeight: 0,
        covers: [createCoverTexture(gl), createCoverTexture(gl)],
      };
      allocateTexture(gpu, this.canvas.width, this.canvas.height);
      // After a GPU reset, the covers go back in.
      this.covers.forEach((cover, slot) => {
        if (cover) uploadCover(gl, gpu.covers[slot], cover.image);
      });
      return gpu;
    } catch (error) {
      console.error("WebGL background unavailable:", error);
      return null;
    }
  }

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault(); // lets the browser restore the context later
    this.gpu = null;
    this.canvas.hidden = true;
  };

  private readonly onContextRestored = (): void => {
    this.gpu = this.init();
    this.canvas.hidden = this.gpu === null;
    this.dirty = true;
  };
}

/** An empty (black) cover texture, sampled with mipmaps. */
function createCoverTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  const black = new Uint8Array([0, 0, 0, 255]);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, black);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/**
 * Puts a cover into `texture` as sRGB (so the shader samples linear light)
 * with mipmaps, which the blur reads from.
 */
function uploadCover(
  gl: WebGL2RenderingContext,
  texture: WebGLTexture,
  image: TexImageSource,
): void {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
}

/** (Re)creates the half-resolution gradient texture for a `width`×`height` screen. */
function allocateTexture(gpu: Gpu, width: number, height: number): void {
  const { gl } = gpu;
  gpu.textureWidth = Math.max(1, Math.round(width * GRADIENT_SCALE));
  gpu.textureHeight = Math.max(1, Math.round(height * GRADIENT_SCALE));
  gl.bindTexture(gl.TEXTURE_2D, gpu.texture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    gpu.textureWidth,
    gpu.textureHeight,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    null,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gpu.framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gpu.texture, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

function makePass<K extends string>(
  gl: WebGL2RenderingContext,
  fragmentSource: string,
  names: readonly K[],
): Pass<K> {
  const program = gl.createProgram();
  const vertex = compile(gl, gl.VERTEX_SHADER, FULLSCREEN_VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`shader link failed: ${gl.getProgramInfoLog(program) ?? "?"}`);
  }
  const u = {} as Uniforms<K>;
  for (const name of names) u[name] = gl.getUniformLocation(program, name);
  return { program, u };
}

function compile(gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("createShader failed");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "?";
    gl.deleteShader(shader);
    throw new Error(`shader compile failed: ${log}`);
  }
  return shader;
}
