// The Obsidian theme's picture (ObsidianSky.tsx): black crystal, from the "Black Edition" weapon wraps the theme is
// from. One pass on the graphics card, no textures.
//
// - The crystal is two layers of small cells (jagged Voronoi patterns), each cell split into flat faces that lean
//   toward its neighbours, like glass that's fractured and crumpled. A little high-frequency warp kinks every edge.
// - The light: one studio softbox, hard-edged like a real one, with a thin strip light beside it. Black glass shows
//   only what it reflects, so each face lights up only when its reflection lands on the softbox. Near the light some
//   faces blaze lavender-grey and their neighbours stay black, and the edges whose bevel turns toward it catch in
//   crisp silver lines that meet in jagged stars, like the wrap's white fractures. Away from it the crystal is only
//   just there, and the screen is deep black. uTilt slides the softbox, so when ObsidianSky.tsx moves it (scrolling,
//   a mouse, a tick) the glitter sweeps across the crystal.
// - A glint wave (uS) is a ring that runs out from a point and lights up the edges it crosses. A tick sends one out
//   from the checkmark.
// - Where text sits (the page's column, uCol), the crystal is exposed darker and then held under uCeil relative
//   luminance, so the theme's text keeps 4.5:1 (obsidian.css). Beside the page, on a wide screen, it shows at full
//   brightness. The two meet over a wide soft ramp, so there's no visible line.
// - Earlier tries that didn't look like the reference: knapped glass with smooth flake scars (grey satin), and
//   separate star-shaped rays (a starry night). The stars come out right only as lit facet edges.
// Colors are the reference's, sampled from it, worked out in linear light and turned into sRGB at the end, with a
// little dither so the dark gradients don't band: black with a faint violet cast, lavender-grey faces, silver-lavender
// edges. No pure black or white.
//
// scripts/make-obsidian-card.py reads this file to draw the shop card, so keep these as plain template strings.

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
uniform float uT;    // seconds, only for the dither
uniform vec2 uCol;   // the text column's left and right edge, CSS pixels
uniform float uCeil; // brightest relative luminance allowed in the column
uniform float uHot;  // 1 normally; 0 makes the margins as dim as the column
uniform vec2 uTilt;  // where the light has moved to, about -1 to 1 each way (0, 0 is at rest)
uniform vec4 uS[4];  // glint waves: x, y (CSS pixels from the top left), age in seconds, strength
varying vec2 v;

vec2 hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}

float hash1(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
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

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// The studio: how much light a reflection that lands at e on the light rig picks up. One softbox, hard-edged like a
// real one, brightest at its top end, with a thin strip light beside it. glow is a soft wide halo around them, for
// the crystal near the light that doesn't catch it head on.
float rig(vec2 e, out float glow) {
  vec2 ld = normalize(vec2(0.78, 0.62));
  float a = dot(e, ld);
  float b = dot(e, vec2(-ld.y, ld.x));
  float along = exp(-b * b * 2.2);
  float box = smoothstep(0.012, 0.0, abs(a - 0.2) - 0.07) * (0.6 + 0.4 * smoothstep(0.28, 0.12, a));
  float strip = smoothstep(0.008, 0.0, abs(a - 0.36) - 0.006);
  glow = exp(-pow((a - 0.22) / 0.2, 2.0)) * along;
  return (box + strip * 0.8) * along;
}

// A layer of crystal: the cells of a jagged Voronoi pattern, each split into flat faces that lean toward its
// neighbours (a low pyramid, or a pit), like fractured glass. Returns the face's lean (xy) and how far this pixel is
// from the nearest edge (z, in cell units); edgeDir gets which way that edge faces (out of the cell).
vec3 crystal(vec2 x, out vec2 id, out vec2 edgeDir) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float d1 = 8.0;
  float d2 = 8.0;
  vec2 r1 = vec2(0.0);
  vec2 r2 = vec2(0.0);
  vec2 g1 = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + 0.1 + 0.8 * hash2(n + g) - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        r2 = r1;
        d1 = d;
        r1 = r;
        g1 = g;
      } else if (d < d2) {
        d2 = d;
        r2 = r;
      }
    }
  }
  id = n + g1;
  edgeDir = normalize(r2 - r1);
  float up = hash1(id + 5.0) < 0.6 ? 1.0 : -1.0;
  float slope = 0.35 + 0.7 * hash1(id + 9.0);
  vec2 lean = edgeDir * slope * up + (hash2(id + 31.0) - 0.5) * 0.6;
  // Distance to the edge between the two nearest points: half the gap between their distances, over their spacing
  float edge = 0.5 * (dot(r2, r2) - dot(r1, r1)) / length(r2 - r1);
  return vec3(lean, edge);
}

void main() {
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float cssPx = uCss.x / uRes.x;
  float S = max(uCss.x, uCss.y);
  vec2 at = (px - 0.5 * uCss) / S;
  // The rig slides with uTilt
  vec2 shift = uTilt * vec2(0.45, 0.35);
  vec2 E = at * 1.3 + shift;

  // Jagged coordinates: a little high-frequency warp kinks every edge, so the crystal looks cracked, not tiled
  vec2 j = px + (vec2(noise(px / 11.0), noise(px / 11.0 + 17.0)) - 0.5) * 3.0;

  // Two layers of crystal, big faces about 30 CSS pixels across and small ones about 12, sheared a little so they
  // look cut. Where both lean, their leans add up, as glass fractures within fractures.
  vec2 idB;
  vec2 idS;
  vec2 eB;
  vec2 eS;
  float SB = 38.0;
  float SS = 15.0;
  vec3 big = crystal(mat2(1.0, 0.25, -0.12, 1.0) * j / SB, idB, eB);
  vec3 small = crystal(mat2(0.95, -0.2, 0.25, 1.0) * j / SS + 40.0, idS, eS);
  vec2 lean = big.xy + small.xy * 0.5;
  float edgeB = big.z * SB;
  float edgeS = small.z * SS;

  // Each face reflects the rig from its own angle: near the softbox's reflection some faces blaze and their
  // neighbours stay black, and far from it they're all dark. So the crystal shows where the light is, as on a real
  // glittering finish.
  float glow;
  float face = rig(E + lean * 0.22, glow);
  float hB = hash1(idB + 17.0);
  float hS = hash1(idS + 53.0);

  // The edges: where faces meet, the glass is a sharp ridge. A ridge whose bevel turns toward the light catches it
  // as a crisp silver line, and the lines meeting at a corner make the reference's jagged stars. Only near the light.
  float aa = max(0.7, cssPx);
  float lineB = 1.0 - smoothstep(0.35 * aa, 1.25 * aa, edgeB);
  float lineS = 1.0 - smoothstep(0.25 * aa, 0.95 * aa, edgeS);
  float g2;
  float ridgeB = rig(E + eB * 0.2, g2) + g2 * g2 * 0.12;
  float ridgeS = rig(E + eS * 0.2, g2) + g2 * g2 * 0.06;
  float spark = max(lineB * ridgeB * (0.55 + 0.45 * hB), lineS * ridgeS * 0.6 * hS);

  // Glint waves: as each ring passes, the ridges it crosses flash
  float wave = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 s = uS[i];
    if (s.w <= 0.0) continue;
    float dist = length(px - s.xy);
    float rad = s.z * 950.0;
    wave += exp(-pow((dist - rad) / 70.0, 2.0)) * exp(-s.z * 0.9) * s.w;
  }

  // The reference's colours, in linear light: black with a faint violet cast, lavender-grey faces, and
  // silver-lavender ridges
  vec3 black = vec3(0.0020, 0.0019, 0.0034);
  vec3 grey = vec3(0.115, 0.11, 0.14);
  vec3 silver = vec3(0.78, 0.76, 0.86);

  // Away from the light only a hint of the crystal: its faces a shade apart, its ridges a shade lighter
  vec3 col = black * (0.75 + 0.6 * hB * hS) + vec3(0.0007, 0.0006, 0.0011) * lineB;
  col += grey * (face * (0.2 + 0.8 * hS * hS) * 1.2 + glow * glow * 0.05 * hB * hS);
  col = mix(col, silver, clamp(spark, 0.0, 1.0));
  col += silver * wave * (0.02 + 0.12 * hB * hS + 0.8 * max(lineB, lineS * 0.6));
  // A thin top coat: the softbox reflected whole, faintly, over everything, so the slab reads as polished
  float glowT;
  col += vec3(0.016, 0.016, 0.020) * rig(E, glowT) + vec3(0.003, 0.003, 0.005) * glowT;

  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edgeCol = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, edgeCol) * uHot;

  // In the column the stone is exposed darker, then held under the ceiling; past 70% of it the light bends smoothly
  // toward it, so ridges still swell instead of clipping
  col *= mix(0.22, 1.0, hot);
  float Lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float cap = mix(uCeil, 1.0, hot);
  float knee = cap * 0.7;
  float Lc = Lum < knee ? Lum : knee + (cap - knee) * (1.0 - exp(-(Lum - knee) / (cap - knee)));
  col *= Lc / max(Lum, 1e-6);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13) * 100.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
