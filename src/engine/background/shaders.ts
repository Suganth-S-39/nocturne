// GLSL (WebGL2) sources for the background (PROMPT.md §8.2). Two passes:
// GRADIENT draws the palette's soft blobs at half resolution (or, for the
// "Album art" background, the blurred cover), COMPOSITE scales that up to the
// screen and adds the vignette, the bottom fade and the film grain at full
// resolution.

/** One triangle that covers the screen; `v_uv` runs 0..1 across it (y up). */
export const FULLSCREEN_VERTEX = /* glsl */ `#version 300 es
out vec2 v_uv;
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * Mesh-like gradient: the base colour with the deep, mid and glow tones mixed
 * in as soft round blobs at the palette's layout points. Each blob drifts on
 * its own slow orbit (30–60 s periods) and a gentle warp keeps their edges
 * from looking like circles. Colours arrive in linear light and leave
 * sRGB-encoded, so the 8-bit texture keeps detail in the dark tones.
 */
export const GRADIENT_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform float u_aspect;  // width / height
uniform float u_time;    // seconds of drift
uniform vec3 u_base;
uniform vec3 u_deep;
uniform vec3 u_mid;
uniform vec3 u_glow;
uniform vec2 u_deepAt;   // layout points, origin top-left
uniform vec2 u_midAt;
uniform vec2 u_glowAt;
// The "Album art" background. The covers are sRGB textures with mipmaps, so
// samples come back in linear light.
uniform sampler2D u_art0;  // the previous cover
uniform sampler2D u_art1;  // the current cover
uniform float u_artBlend;  // 0 = u_art0 … 1 = u_art1
uniform float u_artAmount; // 0 = the blobs … 1 = the cover
uniform vec2 u_artDim;     // how much each cover is dimmed, for the lyrics

// 1 at the centre, ~0.37 at radius (in screen heights), ~0 at twice that.
float blob(vec2 p, vec2 centre, float radius) {
  vec2 d = (p - centre) * vec2(u_aspect, 1.0);
  return exp(-dot(d, d) / (radius * radius));
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// A cover, softly blurred: nine taps around uv from a small mip level.
vec3 blurred(sampler2D art, vec2 uv) {
  const float lod = 2.0;
  const float r = 0.04;
  vec3 c = 4.0 * textureLod(art, uv, lod).rgb;
  c += 2.0 * (textureLod(art, uv + vec2(r, 0.0), lod).rgb + textureLod(art, uv - vec2(r, 0.0), lod).rgb
            + textureLod(art, uv + vec2(0.0, r), lod).rgb + textureLod(art, uv - vec2(0.0, r), lod).rgb);
  c += textureLod(art, uv + vec2(r, r), lod).rgb + textureLod(art, uv - vec2(r, r), lod).rgb
     + textureLod(art, uv + vec2(r, -r), lod).rgb + textureLod(art, uv + vec2(-r, r), lod).rgb;
  return c / 16.0;
}

// The cover fills the screen (cropped like CSS "cover"), zoomed in a little
// and slowly drifting.
vec3 cover(vec2 p, float t) {
  vec2 fill = u_aspect >= 1.0 ? vec2(1.0, 1.0 / u_aspect) : vec2(u_aspect, 1.0);
  vec2 uv = 0.5 + (p - 0.5) * fill / 1.18;
  uv += 0.025 * vec2(sin(t * 0.047), cos(t * 0.039));
  vec3 c = blurred(u_art1, uv) * u_artDim.y;
  if (u_artBlend < 1.0) c = mix(blurred(u_art0, uv) * u_artDim.x, c, u_artBlend);
  // Blurring averages the cover's colours together: win some vividness back.
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(luma), c, 1.2), 0.0);
}

void main() {
  vec2 screen = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 p = screen;
  float t = u_time;
  p += 0.03 * vec2(sin(p.y * 3.3 + t * 0.105), sin(p.x * 2.7 - t * 0.087));
  vec2 deepAt = u_deepAt + vec2(0.05 * sin(t * 0.11 + 1.3), 0.06 * cos(t * 0.13));
  vec2 midAt = u_midAt + vec2(0.07 * cos(t * 0.15 + 0.4), 0.05 * sin(t * 0.12 + 2.1));
  vec2 glowAt = u_glowAt + vec2(0.03 * sin(t * 0.17 + 4.2), 0.06 * cos(t * 0.14 + 0.9));
  vec3 c = u_base;
  c = mix(c, u_deep, blob(p, deepAt, 0.85));
  c = mix(c, u_mid, 0.8 * blob(p, midAt, 0.38));
  c = mix(c, u_glow, blob(p, glowAt, 0.27));
  if (u_artAmount > 0.0) {
    // A touch of the palette's darkest tone ties the cover to the scene.
    vec3 art = mix(cover(screen, t), u_deep, 0.06);
    c = mix(c, art, u_artAmount);
  }
  outColor = vec4(toSrgb(c), 1.0);
}
`;

/**
 * Screen pass: the upscaled gradient, darker toward the edges and the bottom,
 * dimmed while paused, plus monochrome grain. The grain is per device pixel
 * (two hashes summed, so it's softer than flat noise) and gets a new pattern
 * whenever u_frame changes.
 */
export const COMPOSITE_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_gradient;
uniform uint u_frame;        // grain pattern
uniform float u_grain;       // grain strength
uniform float u_vignette;    // edge darkening, 0..1
uniform float u_bottomFade;  // darkening toward the bottom, 0..1
uniform float u_brightness;  // 1 = normal, lower = dimmed

uint hash(uint x) {
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}

float noise(uvec2 pixel, uint frame) {
  return float(hash(pixel.x + hash(pixel.y + hash(frame)))) * (1.0 / 4294967295.0);
}

void main() {
  vec3 c = texture(u_gradient, v_uv).rgb;
  vec2 q = (v_uv - 0.5) * vec2(2.0, 1.8);
  c *= 1.0 - u_vignette * smoothstep(0.55, 1.45, length(q));
  float down = 1.0 - v_uv.y;
  c *= 1.0 - u_bottomFade * smoothstep(0.62, 1.0, down);
  c *= u_brightness;
  uvec2 pixel = uvec2(gl_FragCoord.xy);
  float grain = noise(pixel, u_frame) + noise(pixel, u_frame + 7919u) - 1.0;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c += grain * u_grain * mix(0.55, 1.0, smoothstep(0.0, 0.3, luma));
  outColor = vec4(c, 1.0);
}
`;
