// The Arcane theme's picture (ArcaneSky.tsx): deep indigo stone, cracked all over, with arcane light running through
// the cracks. One pass on the graphics card, no textures, so it's cheap enough to move all the time.
//
// - The cracks are a Voronoi pattern (the edges between random cells), bent by noise so they wander and break up
//   like fractured stone, with a finer web of hairline cracks branching off the big ones. They never move; only the
//   light in them does.
// - The light: slow pulses drift along the cracks, the whole web breathes, and a surge (uS) is a ring of light that
//   runs out from a point and lights every crack it crosses, then lets them fade. A big tick sends one out from the
//   checkmark; quieter ones start on their own now and then.
// - Where text sits (the page's column, uCol), the light is held under uCeil relative luminance, so the theme's
//   text keeps 4.5:1 (arcane.css). That's why the cracks there are a deep electric blue: it's the most vivid color
//   that stays that dark. In the margins beside the page, on a wide screen, the cracks burn up to a pale arcane
//   white-violet. The two meet over a wide soft ramp, so there's no visible line.
// Colors are worked out in linear light and turned into sRGB at the end, with a little dither so the dark
// gradients don't band. There is no black and no white anywhere: the darkest it gets is indigo.
//
// scripts/make-arcane-card.py reads this file to draw the shop card, so keep these as plain template strings.

export const VS = `
attribute vec2 p;
varying vec2 v;
void main() {
  v = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;   // the canvas, in its own pixels
uniform vec2 uCss;   // the same, in CSS pixels
uniform float uT;    // seconds
uniform vec2 uCol;   // the text column's left and right edge, CSS pixels
uniform float uCeil; // brightest relative luminance allowed in the column
uniform float uHot;  // 1 normally; 0 makes the margins as dim as the column (the shop card)
uniform vec4 uS[4];  // surges: x, y (CSS pixels from the top left), age in seconds, strength
varying vec2 v;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

float hash1(vec2 p) {
  return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2(1.0, 0.0)), u.x), mix(hash1(i + vec2(0.0, 1.0)), hash1(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}

// Distance to the nearest edge between Voronoi cells (Inigo Quilez's exact version), in cell units
float crack(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  vec2 mg = vec2(0.0);
  vec2 mr = vec2(0.0);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash2(n + g) - f;
      float d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
      }
    }
  }
  md = 8.0;
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 g = mg + vec2(float(i), float(j));
      vec2 r = g + hash2(n + g) - f;
      vec2 dr = r - mr;
      if (dot(dr, dr) > 0.00001) md = min(md, dot(0.5 * (mr + r), normalize(dr)));
    }
  }
  return md;
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  // Where this pixel is, in CSS pixels from the top left, and in "stone" units (a big cell is about 300px)
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float cssPx = uCss.x / uRes.x;
  vec2 q = px / 300.0;

  // Bend the pattern so the cracks wander, then roughen it so their edges are jagged like broken stone
  vec2 w = vec2(fbm(q * 0.8 + 3.1), fbm(q * 0.8 + 8.7)) - 0.5;
  vec2 qa = q + w * 1.15;
  qa += (vec2(noise(qa * 7.0), noise(qa * 7.0 + 4.3)) - 0.5) * 0.07;

  // The big cracks, and the fine web (a smaller pattern, shown mostly near the big ones)
  float d1 = crack(qa) * 300.0;
  float d2 = crack(qa * 2.7 + 5.0) * 111.0;

  // Not every crack is lit: some fade off into the stone, so it reads as fractures rather than a net
  float lit1 = mix(0.22, 1.0, smoothstep(0.38, 0.62, fbm(q * 0.55 + 11.0)));
  float lit2 = smoothstep(0.4, 0.68, fbm(q * 0.9 + 23.0)) * 0.7 * (0.35 + 0.65 * exp(-d1 / 70.0));

  // Pulses of light drifting along the cracks, and the whole web breathing slowly
  float flow = smoothstep(0.5, 0.92, noise(qa * 1.6 + vec2(uT * 0.09, -uT * 0.06)));
  float flow2 = smoothstep(0.55, 0.95, noise(qa * 3.1 - vec2(uT * 0.05, uT * 0.11)));
  float breathe = 0.82 + 0.18 * sin(uT * 0.55);
  float energy = (0.42 + 1.1 * flow) * breathe;
  float energy2 = (0.35 + 1.0 * flow2) * breathe;

  // Surges: a ring of light running out from a point, lighting the cracks as it passes
  float surge = 0.0;
  float wash = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 s = uS[i];
    if (s.w <= 0.0) continue;
    float dist = length(px - s.xy);
    float r = s.z * 1150.0;
    float ring = exp(-pow((dist - r) / 85.0, 2.0));
    float behind = smoothstep(r + 60.0, r - 420.0, dist) * exp(-s.z * 1.6);
    float fade = exp(-s.z * 0.9) * s.w;
    surge += (ring * 2.6 + behind * 0.9) * fade;
    wash += ring * fade;
  }
  energy += surge;
  energy2 += surge * 0.8;
  // Where text sits the cracks can't get brighter than the ceiling, so a surge shows by how far its light spreads:
  // the glow around each crack it passes widens
  float spread = min(surge, 2.0);

  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edge = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, edge) * uHot;

  // Line shapes: a sharp core at least a pixel wide, a glow around it and a broad haze
  float wCore = max(1.3, 1.1 * cssPx);
  float core1 = smoothstep(wCore, 0.0, d1);
  float glow1 = exp(-d1 / (9.0 + 16.0 * spread));
  float haze1 = exp(-d1 / 48.0);
  float core2 = smoothstep(wCore * 0.8, 0.0, d2);
  float glow2 = exp(-d2 / 5.0);

  // The stone: indigo, a touch more violet toward the bottom, with slow nebula clouds in it
  vec2 uv = px / max(uCss.x, uCss.y);
  float neb = fbm(uv * 2.2 + vec2(uT * 0.006, -uT * 0.004));
  vec3 col = vec3(0.0021, 0.0019, 0.0105);
  col += vec3(0.0030, 0.0008, 0.0110) * smoothstep(0.2, 1.0, 1.0 - v.y);
  col += vec3(0.0040, 0.0010, 0.0190) * smoothstep(0.35, 0.8, neb);
  // Violet veins in the stone itself, like ink in marble
  float vein = 1.0 - abs(2.0 * fbm(qa * 1.9 + 31.0) - 1.0);
  col += vec3(0.0020, 0.0004, 0.0100) * pow(vein, 12.0);
  // Facets: each cell of stone a shade lighter toward its cracks
  col += vec3(0.0006, 0.0006, 0.0045) * exp(-d1 / 60.0);

  vec3 blue = vec3(0.050, 0.040, 1.0);
  vec3 violet = vec3(0.150, 0.025, 0.85);
  vec3 arcane = vec3(0.62, 0.66, 1.0);

  float e1 = lit1 * energy;
  float e2 = lit2 * energy2;
  col += violet * (haze1 * 0.004 + glow1 * 0.050) * e1;
  col += blue * core1 * 0.42 * e1;
  col += blue * (core2 * 0.20 + glow2 * 0.025) * e2;
  // The surge's wavefront lights the stone itself a little, not just the cracks
  col += violet * wash * 0.006;
  // Burning white-violet at the heart of the cracks, only in the margins
  col += hot * (arcane * core1 * 0.55 * e1 * e1 + arcane * core2 * 0.25 * e2 * e2 + violet * glow1 * 0.20 * e1 + violet * haze1 * 0.05 * e1);

  // Hold the light under the ceiling where text sits: past half the ceiling it bends smoothly toward it, so pulses
  // still swell and fade there instead of flattening out
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float ceil = mix(uCeil, 1.0, hot);
  float knee = ceil * 0.5;
  float Lc = L < knee ? L : knee + (ceil - knee) * (1.0 - exp(-(L - knee) / (ceil - knee)));
  col *= Lc / max(L, 1e-6);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13)) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
