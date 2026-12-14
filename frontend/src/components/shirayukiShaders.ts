// The Shirayuki theme's picture (ShirayukiSky.tsx): a still winter night made abstract from the reference, like
// Arcane and Moonstone are, with a veil of ice fabric and ribbons of icy silk sweeping through it and snow hanging in
// the air. One pass on the graphics card, no textures.
//
// - The night (night()): black and starry overhead, and below it one field of fractured crystal colored as the
//   reference is from top to bottom (ramp()): indigo facets dissolving into the stars, frosted teal with glitter
//   like the frozen trees behind her, steel blue, and periwinkle into near white like the glowing ice she stands
//   on, with mist drifting over it. No horizon, ground or buildings.
// - The ribbons: long, thin bands of silk that twist as they go, so they narrow to a bright line where they turn
//   edge-on and widen into a pale, translucent sheet where they face you, with lit edges and a sheen across them,
//   glowing from within and shining into the air around them in a soft, shimmering halo. uFlow moves them;
//   ShirayukiSky.tsx moves it only when you scroll or tick.
// - The snow: five layers, fine and sharp far away up to big soft flakes close by, a few of them glinting like
//   frost. uFall lets them fall and uDrift slides them past at different depths when the page scrolls; when both
//   stop, the snow stops where it is, hanging in the air.
// - A frost bloom (uS) is a ring of ice crystals that glints out from a point. A tick sends one from the checkmark.
// - Where text sits (the page's column, uCol), the picture is exposed darker and held under uCeil relative
//   luminance, so the theme's text keeps 4.5:1 (shirayuki.css). What would have been brighter turns a vivid
//   sapphire at that same brightness instead, so the ribbons and snow still glow there. Beside the page, on a wide
//   screen, it shows at full brightness.
// Colors are worked out in linear light and turned into sRGB at the end, with a little dither so the dark gradients
// don't band. No pure black or white: the darkest is a navy black, the brightest an icy white.
//
// uFall wraps at 40 and uDrift at 2400 (ShirayukiSky.tsx), so every rate below that uses them is a whole number of
// cells or turns over that period: the snow never jumps when they wrap.
//
// scripts/make-shirayuki-card.py reads this file to draw the shop card, so keep these as plain template strings.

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

uniform vec2 uRes;    // the canvas, in its own pixels
uniform vec2 uCss;    // the same, in CSS pixels
uniform float uT;     // seconds, only for the dither
uniform vec2 uCol;    // the text column's left and right edge, CSS pixels
uniform float uCeil;  // brightest relative luminance allowed in the column
uniform float uHot;   // 1 normally; 0 makes the margins as dim as the column
uniform float uFall;  // how far the snow has fallen, 0 to 40
uniform float uDrift; // how far the page has scrolled, CSS pixels, 0 to 2400
uniform float uFlow;  // the ribbons' phase, radians, 0 to 2 pi
uniform float uFlare; // a big tick lights the ribbons up, 0 to 1
uniform vec4 uS[4];   // frost blooms: x, y (CSS pixels from the top left), age in seconds, strength
varying vec2 v;

const float TAU = 6.2831853;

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

// The colors, in linear light
const vec3 SILK = vec3(0.76, 0.92, 1.0);   // a ribbon facing you
const vec3 EDGE = vec3(0.08, 0.50, 1.0);   // its edges and its glow
const vec3 ICE = vec3(0.84, 0.95, 1.0);    // snow, glints, the brightest frost
const vec3 MIST = vec3(0.28, 0.74, 1.0);   // the glow off the ice
const vec3 AZURE = vec3(0.05, 0.34, 0.95); // the deep blue in the veil's cloth

// One ribbon of silk, along a path (see ribbons()). x is how far along it this pixel is and dist how far off its
// middle (both in units of the screen's height), len its length, hw its widest half-width, tw how fast it twists and
// from where, aa a pixel, blur how much wider and softer (0 for now). Returns its light (rgb) and how
// much of what's behind it shows through (a).
vec4 silk(float x, float dist, float slope, float len, float hw, vec2 tw, float aa, float blur) {
  dist /= sqrt(1.0 + slope * slope);
  // The twist: how squarely it faces you here
  float th = tw.x * x + tw.y + 2.0 * uFlow;
  float face = abs(cos(th));
  // It thins out to nothing at both ends, so it seems to trail away rather than stop
  float t = x / len;
  float ends = smoothstep(0.0, 0.22, t) * smoothstep(1.0, 0.6, t) * step(0.0, t) * step(t, 1.0);
  float w = hw * (0.08 + 0.92 * face) * mix(0.2, 1.0, ends) + blur;
  float s = dist / w;
  float cover = (1.0 - smoothstep(1.0 - (aa + blur) / w, 1.0 + aa / w, abs(s))) * ends;
  // Silk: a translucent icy blue, its two edges lit white, a soft sheen across it that slides as it twists
  float sheen = exp(-pow((s - 0.6 * sin(th)) * 2.4, 2.0));
  float rim = smoothstep(0.5, 0.95, abs(s));
  vec3 col = EDGE * (0.04 + 0.07 * face) + SILK * sheen * face * 0.3 + ICE * rim * (0.45 + 0.45 * face);
  // Edge-on, it's a single thread of light
  col += ICE * (1.0 - face) * (1.0 - face) * 0.8;
  // It glows from within: a luminous core of white-cyan light through the silk, brightest along its middle
  col += mix(MIST, ICE, 0.6) * exp(-s * s * 3.0) * (0.22 + 0.18 * face);
  // And it shines into the air around it, in three layers: a tight white-cyan halo hugging it, a cyan one around
  // that, and a faint wide azure aura. Strongest where it turns edge-on into a thread of light, and brightening and
  // dimming gently along its length, so it shimmers rather than glowing evenly like a tube.
  float d = abs(dist);
  float shimmer = 0.75 + 0.25 * sin(x * 9.0 + tw.y * 3.0 + uFlow);
  float strength = ends * shimmer * (0.8 + 0.5 * (1.0 - face));
  vec3 halo = mix(MIST, ICE, 0.7) * exp(-pow(d / (w + 0.005 + blur), 2.0)) * 0.45
    + MIST * exp(-d / 0.016) * 0.26
    + EDGE * exp(-pow(d / (0.075 + blur * 2.0), 2.0)) * 0.16;
  return vec4(col * cover + halo * strength, 1.0 - cover * (0.15 + 0.2 * face));
}

// The ribbons, over bg: three trailing together in a long loose sweep up from the lower left, parting and braiding
// as they go, and one more curling down the right side
vec3 ribbons(vec2 p, vec3 bg, float aspect, float aa, float blur) {
  vec3 col = bg;
  // Narrower on a phone, where the screen's height is long for its width
  float thin = clamp(aspect, 0.62, 1.0);
  // The sweep's path: x along it, y across it
  float a = -0.3;
  vec2 o = vec2(-0.42, 0.74);
  vec2 dir = vec2(cos(a), sin(a));
  vec2 d0 = p - o;
  float x = dot(d0, dir);
  float y = dot(d0, vec2(-dir.y, dir.x));
  float len = aspect * 1.08 + 0.6;
  float k1 = 2.6;
  float k2 = 5.3;
  float yc = 0.11 * sin(k1 * x + 0.5 + uFlow) + 0.025 * sin(k2 * x + 1.9 - uFlow);
  float dyc = 0.11 * k1 * cos(k1 * x + 0.5 + uFlow) + 0.025 * k2 * cos(k2 * x + 1.9 - uFlow);
  // How far apart the three are: close at the start, fanning out as they trail
  float fan = 0.008 + 0.05 * smoothstep(0.0, len, x);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float kk = 3.1 + fi * 1.7;
    float ph = fi * 2.3 + 0.7;
    float off = (fi - 1.0) * fan + fan * 0.9 * sin(kk * x + ph + uFlow * (fi - 1.0));
    float doff = fan * 0.9 * kk * cos(kk * x + ph + uFlow * (fi - 1.0));
    float l = len * (0.78 + 0.11 * fi);
    vec4 r = silk(x, y - yc - off, dyc + doff, l, (0.0105 - fi * 0.002) * thin, vec2(6.0 + fi * 2.5, fi * 1.9), aa, blur);
    col = col * r.a + r.rgb;
  }
  // The one down the right side, curling as it falls and trailing away before the ice
  a = 1.92;
  o = vec2(aspect * 0.93, -0.05);
  dir = vec2(cos(a), sin(a));
  d0 = p - o;
  x = dot(d0, dir);
  y = dot(d0, vec2(-dir.y, dir.x));
  yc = 0.07 * sin(4.2 * x + 2.2 + uFlow) + 0.02 * sin(8.0 * x + 0.4 - uFlow);
  dyc = 0.07 * 4.2 * cos(4.2 * x + 2.2 + uFlow) + 0.02 * 8.0 * cos(8.0 * x + 0.4 - uFlow);
  vec4 r = silk(x, y - yc, dyc, 0.78, 0.007 * thin, vec2(7.5, 0.6), aa, blur);
  col = col * r.a + r.rgb;
  return bg + (col - bg) * (1.0 + uFlare * 1.2);
}

// One layer of snow. cell is how far apart the flakes sit (CSS pixels), fall how many cells they fall over the
// 40 that uFall runs, par how much the scroll slides them (a whole number of cells over 2400 pixels), rad their
// size, blur how soft, dens how many cells have one.
vec3 snow(vec2 px, float cell, float fall, float par, float rad, float blur, float dens, float seed, float glints) {
  vec2 p = px / cell;
  p.y -= uFall / 40.0 * fall;
  p.y += uDrift / 2400.0 * par;
  vec2 id = floor(p + vec2(seed, seed * 1.7));
  vec2 f = fract(p);
  if (hash1(id + seed) > dens) return vec3(0.0);
  vec2 r = hash2(id * 1.3 + seed);
  float size = rad * (0.55 + 0.9 * hash1(id + 7.0 + seed));
  float sway = 0.12;
  float arm = size * 4.0 + 1.0;
  float m = (max(size + blur * 2.0, arm) + 2.0) / cell + sway;
  vec2 c = m + (1.0 - 2.0 * m) * r;
  // Each drifts a little side to side as it falls, three times over the 40
  c.x += sway * sin(uFall * TAU / 40.0 * 3.0 + r.y * TAU);
  vec2 q = (f - c) * cell;
  float d = length(q);
  float disk = 1.0 - smoothstep(max(size - blur, 0.0), size + blur + 0.6, d);
  // A bokeh flake is a little brighter at its rim, like an out-of-focus light
  disk *= 1.0 + smoothstep(size - blur * 1.5, size, d) * step(1.5, blur) * 0.35;
  float b = 0.55 + 0.45 * hash1(id + 3.0 + seed);
  // A few catch the light: a four-pointed glint, like frost
  float g = 0.0;
  if (hash1(id + 11.0 + seed) < glints) {
    vec2 t = max(1.0 - abs(q) / arm, 0.0);
    g = (exp(-abs(q.y) * 1.5) * t.x * t.x + exp(-abs(q.x) * 1.5) * t.y * t.y) * 0.5;
    b = 1.0;
  }
  return ICE * (disk + g) * b;
}

// The nearest of a field of cells around x (a Voronoi pattern), for shards of ice: how far x is from the cell's
// edge (x), a number for the cell (y) and where x is from the cell's middle (zw), so each can be shaded as a facet
vec4 cells(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float d1 = 8.0;
  float d2 = 8.0;
  vec2 id = vec2(0.0);
  vec2 rel = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash2(n + g) - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        id = n + g;
        rel = r;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return vec4(sqrt(d2) - sqrt(d1), hash1(id), -rel);
}

// The reference's colors, in linear light, top to bottom: black sky, indigo, deep teal where the frozen trees stand,
// steel teal, then the ice floor's periwinkle and its near-white
const vec3 INDIGO = vec3(0.0035, 0.004, 0.022);
const vec3 DEEP = vec3(0.0004, 0.019, 0.06);
const vec3 TEAL = vec3(0.0015, 0.05, 0.12);
const vec3 STEEL = vec3(0.037, 0.145, 0.27);
const vec3 PERI = vec3(0.136, 0.45, 0.99);
const vec3 PALE = vec3(0.4, 0.64, 0.99);

// The reference's colors as one ramp, top of the picture to bottom (v 0 to 1): black sky, indigo, deep teal,
// teal, steel blue, the ice's periwinkle and its near white
vec3 ramp(float v) {
  v = clamp(v, 0.0, 1.0);
  vec3 c = mix(vec3(0.0002, 0.0003, 0.001), INDIGO, smoothstep(0.0, 0.2, v));
  c = mix(c, DEEP, smoothstep(0.2, 0.4, v));
  c = mix(c, TEAL * 1.5, smoothstep(0.4, 0.55, v));
  c = mix(c, STEEL, smoothstep(0.55, 0.7, v));
  c = mix(c, PERI, smoothstep(0.7, 0.86, v));
  return mix(c, PALE, smoothstep(0.86, 1.0, v));
}

// The night, made abstract from the reference: black and starry overhead, and below it one field of fractured
// crystal, like Moonstone's, colored as the reference is from top to bottom. Each facet takes the color of its
// height, a little lighter or darker than its neighbours: indigo at the top, where facets break off into the stars
// in a jagged line, then teal with a frosty mottle and glitter through it, like the frozen trees behind her, then
// steel blue, and periwinkle into near white at the bottom, like the glowing ice she stands on, with mist drifting
// over it. Smaller facets break up the big ones. The lit facets have a bright rim along their edges.
vec3 night(vec2 p) {
  float h = p.y;
  // Where the reference's colors are at this height
  float base = clamp((h - 0.34) / 0.64, 0.0, 1.0);
  // The big facets, warped a little so they're shards rather than tiles, and smaller ones inside them
  vec2 q = vec2(p.x * 4.6, h * 6.8);
  q += 0.45 * vec2(fbm(q * 0.6 + 3.0), fbm(q * 0.6 + 9.0));
  vec4 big = cells(q);
  vec4 small = cells(q * 2.7 + 5.0);
  // Each facet's place in the ramp: its middle's height, nudged by its own number, so neighbours differ
  float hc = h - big.w / 6.8;
  float v = clamp((hc - 0.34) / 0.64, 0.0, 1.0) + (big.y - 0.5) * 0.22 + (small.y - 0.5) * 0.06;
  // Each is a slab of ice tilted its own way, lit from the glowing ice below: lighter toward its lower edge
  v += 0.05 * dot(hash2(vec2(big.y * 37.0, 1.0)) - 0.5, big.zw) + 0.07 * big.w;
  // A frosty mottle through the teal, like frozen leaves out of focus
  vec2 mq = vec2(p.x * 18.0, h * 14.0);
  float mot = fbm(mq + vec2(0.0, fbm(mq * 0.5 + 8.0)));
  float tealBand = smoothstep(0.25, 0.45, base) * (1.0 - smoothstep(0.7, 0.85, base));
  v += (mot - 0.5) * 0.32 * tealBand;
  // The top facets break off into the night: below a threshold a facet is sky
  // The top facets fade into the night one by one, each at its own pace, so the crystal dissolves into the stars
  // rather than ending in a dark edge
  float sky = smoothstep(0.08, 0.3, v) * smoothstep(0.24, 0.5, hc + (big.y - 0.5) * 0.12);
  vec3 c = ramp(v) * sky;
  // Seams between facets, fine and dark, and a bright rim along the edges of the lit ones
  // (sharp in some places and gone in others, as broken ice is, rather than outlining every facet the same)
  float seam = smoothstep(0.35, 0.75, noise(q * 1.3 + 7.0));
  c *= mix(1.0, 0.72 + 0.28 * smoothstep(0.0, 0.025, big.x), sky * seam);
  c *= 0.92 + 0.08 * smoothstep(0.0, 0.03, small.x);
  c += mix(MIST, ICE, base) * exp(-big.x / 0.025) * smoothstep(0.55, 0.95, big.y) * smoothstep(0.3, 0.8, base) * 0.18 * sky;
  // Ice is translucent: light gathers just inside each slab's edges, as it does in a block of ice, softly
  c += ramp(v + 0.2) * exp(-big.x / 0.09) * (1.0 - exp(-big.x / 0.012)) * 0.22 * sky;

  // Glitter: snow catching the light, thickest in the teal and the ice
  vec2 gp = vec2(p.x, h) * 340.0;
  vec2 gid = floor(gp);
  vec2 gf = fract(gp) - 0.5 + (hash2(gid + 5.0) - 0.5) * 0.6;
  float glit = step(0.93, hash1(gid + 77.0)) * exp(-dot(gf, gf) * 45.0) * (0.5 + 0.5 * hash1(gid + 3.0));
  c += mix(MIST, ICE, 0.5) * glit * smoothstep(0.2, 0.6, base) * (0.3 + 0.5 * base) * sky;

  // Mist drifting over the ice at the bottom, glowing, and its light rising a little into the teal
  float wisp = fbm(vec2(p.x * 2.4, h * 7.0) + vec2(uDrift / 2400.0 * 2.0, 0.0));
  c += mix(PERI, ICE, 0.55) * smoothstep(0.45, 0.85, wisp) * smoothstep(0.55, 1.0, base) * 0.45;
  c += PERI * 0.03 * smoothstep(0.3, 1.0, base) * (0.5 + wisp);
  return c;
}

// The veil: a long sleeve of ice fabric falling down the right side, flaring as it falls. Its cloth is a
// crystalline mottle of deep azure and white, like frost on silk, in long folds that catch the light, with lit
// hems, and it's translucent. Returns its light (rgb) and how much of what's behind it shows through (a).
vec4 veil(vec2 p, float aspect, float k) {
  // On a phone it falls steeper and narrower, near the edge, so it doesn't fill the screen
  float a = mix(1.74, 1.98, k);
  vec2 o = vec2(aspect - 0.06 * k, -0.12);
  vec2 dir = vec2(cos(a), sin(a));
  vec2 d0 = p - o;
  float x = dot(d0, dir);
  float y = dot(d0, vec2(-dir.y, dir.x));
  float t = x / 1.05;
  if (t < -0.05 || t > 1.05) return vec4(0.0, 0.0, 0.0, 1.0);
  float yc = 0.07 * sin(2.4 * x + 0.6 + uFlow) + 0.025 * sin(5.0 * x + 2.2 - uFlow);
  float hw = mix(0.035, 0.15, smoothstep(0.0, 1.0, t)) * (1.0 + 0.12 * sin(3.0 * x + uFlow)) * mix(0.55, 1.0, k);
  float s = (y - yc) / hw;
  // Past where its glow has faded, nothing to draw
  if (abs(y - yc) > hw * 1.2 + 0.5) return vec4(0.0, 0.0, 0.0, 1.0);
  float ends = smoothstep(0.0, 0.12, t) * smoothstep(1.0, 0.55, t);
  // Its hems flow: each side waves on its own, so it reads as cloth rather than a beam of light
  float side = s < 0.0 ? -1.0 : 1.0;
  float rim = 0.88 + 0.12 * sin(x * 8.0 + side * 1.9 + uFlow) + 0.05 * sin(x * 19.0 + side * 4.0 - uFlow);
  float body = (1.0 - smoothstep(rim - 0.3, rim, abs(s))) * ends;
  // Long folds running down it, rippling with it: the light catches their crests
  float warp = fbm(vec2(x * 2.0, s * 0.7) + 11.0);
  float fold = 0.5 + 0.5 * sin(s * 9.0 + x * 1.2 + warp * 3.5 + uFlow);
  // The cloth, like the reference's: luminous white-cyan, mottled with small patches of azure like watercolor on
  // ice, frost crystals in the white, and fine glints
  vec2 tp = vec2(x * 24.0, (y - yc) * 34.0);
  float mottle = fbm(tp + vec2(fbm(tp * 0.45 + 3.0) * 2.0, 0.0));
  // Mostly pale: the azure sits in the folds' shadows, broken up by the mottle, as watercolor shading would
  float white = smoothstep(0.2, 0.55, fold * 0.7 + (mottle - 0.5) * 1.1 + 0.1);
  // Frost: the edges of small crystal cells, drawn as fine white lines where the cloth is pale
  vec2 cn = floor(tp * 0.9);
  vec2 cfr = fract(tp * 0.9);
  float c1 = 8.0;
  float c2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o2 = g + hash2(cn + g + 17.0) - cfr;
      float d = dot(o2, o2);
      if (d < c1) {
        c2 = c1;
        c1 = d;
      } else if (d < c2) {
        c2 = d;
      }
    }
  }
  float frost = (1.0 - smoothstep(0.0, 0.05, sqrt(c2) - sqrt(c1))) * smoothstep(0.45, 0.8, mottle) * smoothstep(0.45, 0.7, noise(tp * 0.3 + 5.0));
  vec2 cid = floor(tp * 1.6);
  vec2 cf = fract(tp * 1.6) - 0.5 + (hash2(cid) - 0.5) * 0.5;
  float sparkle = step(0.82, hash1(cid + 4.0)) * exp(-dot(cf, cf) * 60.0);
  vec3 pale = mix(MIST, ICE, 0.55) * 1.25;
  vec3 cloth = mix(AZURE * 0.75 + vec3(0.0, 0.05, 0.1), pale, white) * (0.55 + 0.45 * fold);
  cloth += ICE * (frost * 0.22 + sparkle * (0.5 + 0.8 * white));
  // Its hems are lit white, and it glows in the air around it
  float hem = exp(-pow((abs(s) - rim + 0.06) / 0.05, 2.0)) * ends;
  // It's lit from within: a soft glow over the pale parts, as if the light bled out of them
  vec3 light = cloth * body * 0.8 + MIST * white * body * 0.08 + ICE * hem * 0.45;
  float beyond = max(abs(s) - rim, 0.0) * hw;
  light += EDGE * exp(-pow(beyond / 0.06, 2.0)) * ends * 0.09 + MIST * exp(-pow(beyond / 0.16, 2.0)) * ends * 0.05;
  return vec4(light, 1.0 - body * 0.75);
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float H = uCss.y;
  float aspect = uCss.x / H;
  vec2 p = px / H;
  float cssPx = uCss.x / uRes.x;
  float aa = cssPx * 0.9 / H;

  // How big the veil is drawn: smaller on a narrow screen like a phone's
  float k = clamp(aspect / 1.3, 0.45, 1.0);

  // ---------- The night, the frozen grove and the ice floor ----------
  vec3 col = night(p);
  // A broad cold light where the veil hangs, as if it lit the air around it
  vec2 ad = (p - vec2(aspect - 0.3 * k, 0.42)) / vec2(0.5 * k, 0.6);
  float aura = exp(-dot(ad, ad));
  col += vec3(0.003, 0.026, 0.075) * aura;
  // Stars: fine sparkles, some cyan, in the dark above the grove, sliding a touch as the page scrolls
  vec2 sp = (px + vec2(0.0, -uDrift / 2400.0 * 36.0)) / 6.0;
  vec2 sid = floor(sp);
  if (hash1(sid) < 0.06 + 0.08 * aura) {
    vec2 sc = 0.25 + 0.5 * hash2(sid);
    float sd = length(fract(sp) - sc) * 6.0;
    col += mix(ICE, MIST, hash1(sid + 9.0)) * (1.0 - smoothstep(0.2, 1.1 + cssPx * 0.5, sd)) * pow(hash1(sid + 4.0), 3.0) * 0.45 * (1.0 - smoothstep(0.45, 0.7, p.y));
  }
  // The veil's light, a soft streak on the ice below where it falls
  col += MIST * 0.08 * exp(-pow((p.x - aspect + 0.45 * k) / 0.09, 2.0)) * smoothstep(0.8, 0.85, p.y);

  // ---------- The veil and the ribbons ----------
  vec4 vl = veil(p, aspect, k);
  col = col * vl.a + vl.rgb * (1.0 + uFlare * 0.8);
  vec3 beforeRibbons = col;
  col = ribbons(p, col, aspect, aa, 0.0);
  // The ribbons' own light, kept apart so that where text sits they can be given the brightest part of what's
  // allowed (below)
  vec3 rib = max(col - beforeRibbons, 0.0);

  // ---------- The snow, far to near, a little cyan ----------
  vec3 flakes = vec3(0.0);
  flakes += snow(px, 20.0, 28.0, 12.0, 0.55, 0.0, 0.4, 0.0, 0.0) * 0.4;
  flakes += snow(px, 34.0, 30.0, 20.0, 0.8, 0.2, 0.34, 13.0, 0.03) * 0.6;
  flakes += snow(px, 56.0, 30.0, 25.0, 1.2, 0.5, 0.3, 29.0, 0.05) * 0.8;
  flakes += snow(px, 96.0, 24.0, 20.0, 2.0, 1.6, 0.22, 47.0, 0.0) * 0.5;
  flakes += snow(px, 170.0, 20.0, 15.0, 4.2, 3.6, 0.2, 71.0, 0.0) * 0.28;
  col += flakes * mix(vec3(1.0), MIST * 1.3, 0.25);

  // ---------- Frost blooms: as each ring passes, ice crystals glint out of the air and a cold light runs with it ----------
  float bloom = 0.0;
  float wash = 0.0;
  vec2 cp = px / 14.0;
  vec2 cid = floor(cp);
  float cr = hash1(cid + 91.0);
  float crystal = 0.0;
  if (cr < 0.3) {
    vec2 q = (fract(cp) - 0.35 - 0.3 * hash2(cid + 5.0)) * 14.0;
    vec2 t = max(1.0 - abs(q) / 4.5, 0.0);
    crystal = exp(-abs(q.y) * 1.6) * t.x * t.x + exp(-abs(q.x) * 1.6) * t.y * t.y;
  }
  for (int i = 0; i < 4; i++) {
    vec4 s = uS[i];
    if (s.w <= 0.0) continue;
    float dist = length(px - s.xy);
    float rr = s.z * 520.0;
    float fade = exp(-s.z * 1.1) * s.w;
    bloom += exp(-pow((dist - rr) / (26.0 + 40.0 * cr), 2.0)) * fade;
    wash += exp(-pow((dist - rr) / 90.0, 2.0)) * fade;
  }
  col += ICE * crystal * bloom * 1.6 + EDGE * wash * 0.05;

  // ---------- Held dark where text sits ----------
  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edge = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 240.0, edge) * uHot;
  // In the column, light is rolled off so it never reaches the ceiling. The ribbons are rolled off apart from
  // everything else, so they can glow there:
  // - The rest is exposed darker and held to half the ceiling, L / (1 + L / ceiling): the dark sky is barely
  //   touched, and brighter things stay brighter than dimmer ones, so the veil keeps its folds. What was dimmed most
  //   turns sapphire at the same brightness: blue adds little to luminance, so it can still glow there without
  //   costing the text any contrast.
  // - The ribbons get the room left above it, rolled off gently, so their cores take nearly all of it and their
  //   halo much less, and they stay crisp. They turn an electric azure at the same brightness, which reads as light
  //   where a dim white would read as grey.
  // Together the two never pass the ceiling. Beside the page only the very brightest is rolled off, past 70%.
  vec3 W = vec3(0.2126, 0.7152, 0.0722);
  float L = dot(col, W);
  float Lk = L < 0.7 ? L : 0.7 + 0.3 * (1.0 - exp(-(L - 0.7) / 0.3));
  vec3 rest = col - rib;
  float LB = max(dot(rest, W), 1e-6);
  float LR = max(dot(rib, W), 1e-6);
  float LBe = LB * 0.5;
  float LBc = LBe / (1.0 + LBe / (uCeil * 0.5));
  vec3 sapphire = vec3(0.04, 0.36, 1.0);
  vec3 restH = mix(rest * (LBc / LB), sapphire * (LBc / dot(sapphire, W)), smoothstep(0.3, 0.9, 1.0 - LBc / LB) * 0.75);
  float LRc = (uCeil - LBc) * LR / (LR + 0.35);
  vec3 azure = vec3(0.02, 0.17, 1.0);
  vec3 ribH = mix(rib * (LRc / LR), azure * (LRc / dot(azure, W)), smoothstep(0.3, 0.9, 1.0 - LRc / LR) * 0.85);
  col = mix(restH + ribH, col * (Lk / max(L, 1e-6)), hot);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13) * 100.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
