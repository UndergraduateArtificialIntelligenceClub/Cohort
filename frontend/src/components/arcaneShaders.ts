// The Arcane theme's picture (ArcaneSky.tsx): the darkest navy, marbled with cracked veins of arcane blue, like a
// piece of enchanted gear. One pass on the graphics card, no textures, so it's cheap enough to move all the time.
//
// - The veins are the ridges of warped noise, cut off sharply so they come out as flat pools and streaks with torn
//   edges, thicker in some places than others, with dark specks through them so they look cracked rather than
//   painted on. Thin crack tendrils (the edges of a Voronoi pattern) run between them through the dark. None of it
//   moves; only the light in it does.
// - The light: slow pulses drift through the veins, they breathe, and a surge (uS) is a ring of light that runs out
//   from a point and lights every vein it crosses, then lets them fade. A big tick sends one out from the checkmark;
//   quieter ones start on their own now and then.
// - Where text sits (the page's column, uCol), the light is held under uCeil relative luminance, so the theme's
//   text keeps 4.5:1 (arcane.css). The veins' arcane blue is about as bright as that allows, so they look the same
//   there; in the margins beside the page, on a wide screen, they burn up to lavender with a bloom around them. The
//   two meet over a wide soft ramp, so there's no visible line.
// Colors are worked out in linear light and turned into sRGB at the end, with a little dither so the dark
// gradients don't band. No pure black or white: the darkest it gets is navy.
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
  // Where this pixel is, in CSS pixels from the top left, and in stone units (about 220px each)
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float cssPx = uCss.x / uRes.x;
  vec2 q = px / 220.0;

  // Bend everything so nothing lines up
  vec2 w = vec2(fbm(q * 0.7 + 3.1), fbm(q * 0.7 + 8.7)) - 0.5;
  vec2 qa = q + w * 1.3;

  // Pulses of light drifting through the stone, and everything breathing slowly
  float flow = smoothstep(0.45, 0.9, noise(qa * 1.4 + vec2(uT * 0.08, -uT * 0.055)));
  float breathe = 0.86 + 0.14 * sin(uT * 0.55);

  // Surges: a ring of light running out from a point, lighting the stone as it passes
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
  // Where text sits the stone can't get brighter than the ceiling, so a surge shows by how far its light spreads:
  // the glow around every splotch it passes widens
  float spread = min(surge, 2.0);
  float energy = (0.8 + 0.45 * flow) * breathe + surge;

  // The splotches: the ridges of warped noise, cut off sharply, with torn edges, thicker in some places than
  // others, so they come out as flat pools and veins of light like cracked marble
  float ridge = 1.0 - abs(2.0 * fbm(qa * 1.3 + 7.0) - 1.0);
  ridge += (noise(qa * 9.0) - 0.5) * 0.09 + (noise(qa * 23.0) - 0.5) * 0.05 + (noise(qa * 51.0) - 0.5) * 0.025;
  float thr = mix(0.965, 0.9, smoothstep(0.35, 0.8, noise(qa * 0.9 + 5.0)));
  float aa = 0.006 * max(1.0, cssPx);
  float blot = smoothstep(thr - aa, thr + aa, ridge);
  // A thin brighter rim just inside each edge
  float rim = blot * (1.0 - smoothstep(thr + 0.01, thr + 0.035, ridge));
  // The glow just outside, widening as a surge passes
  float near = smoothstep(thr - 0.2 - 0.25 * spread, thr, ridge) * (1.0 - blot);
  // Dark specks and holes through the splotches, so they look broken rather than painted on
  float holes = smoothstep(0.7, 0.74, noise(qa * 13.0 + 9.0)) + smoothstep(0.76, 0.79, noise(qa * 31.0 + 2.0));
  blot *= 1.0 - 0.92 * min(holes, 1.0);

  // Thin crack tendrils running from splotch to splotch through the dark stone
  float d1 = crack(qa * 0.9) * 289.0;
  float lit = max(smoothstep(0.5, 0.66, fbm(q * 0.6 + 11.0)), near * 0.9);
  float wc = mix(0.7, 2.0, noise(qa * 3.0)) * max(1.0, cssPx);
  float tend = smoothstep(wc, wc * 0.25, d1) * lit;
  float tendGlow = exp(-d1 / (6.0 + 14.0 * spread)) * lit;

  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edge = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, edge) * uHot;

  // The stone: the darkest navy, with faint slow clouds of blue in it
  vec2 uv = px / max(uCss.x, uCss.y);
  float neb = fbm(uv * 2.2 + vec2(uT * 0.006, -uT * 0.004));
  vec3 col = vec3(0.0012, 0.0015, 0.0050);
  col += vec3(0.0008, 0.0010, 0.0060) * smoothstep(0.35, 0.85, neb);
  col += vec3(0.0010, 0.0008, 0.0050) * smoothstep(0.3, 1.0, 1.0 - v.y);

  // Arcane blue (the splotches), electric blue for glow, pale lavender for light at full strength
  vec3 splotch = vec3(0.034, 0.040, 0.44);
  vec3 electric = vec3(0.07, 0.07, 1.0);
  vec3 lavender = vec3(0.66, 0.68, 1.0);

  col += splotch * (blot * 0.95 + rim * 0.35) * energy;
  col += splotch * tend * 0.85 * energy;
  col += electric * (near * near * 0.022 + tendGlow * 0.012) * energy;
  // The surge's wavefront lights the stone itself a little
  col += electric * wash * 0.006;
  // In the margins the light burns lavender at the heart of the splotches and tendrils, with a bloom around them
  col += hot * (lavender * (rim * 0.5 + blot * 0.12 + tend * 0.45) * energy * energy + electric * (near * 0.09 + tendGlow * 0.05) * energy);

  // Hold the light under the ceiling where text sits: past 70% of it, it bends smoothly toward it, so the
  // splotches stay flat and pulses still swell instead of clipping
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float ceil = mix(uCeil, 1.0, hot);
  float knee = ceil * 0.7;
  float Lc = L < knee ? L : knee + (ceil - knee) * (1.0 - exp(-(L - knee) / (ceil - knee)));
  col *= Lc / max(L, 1e-6);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13)) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
