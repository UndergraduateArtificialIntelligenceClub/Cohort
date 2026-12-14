// The Shirayuki theme's picture (ShirayukiSky.tsx): abstract and ethereal, like Arcane and Moonstone. Drapes of ice
// silk in the colors of the dress in the reference sweep through a starry night over fractured ice, with ribbons
// looping through it and snow hanging in the air. Nothing in it is a place or a thing: no lake, shore or bridge.
// One pass on the graphics card, no textures.
//
// - The night (sky()): near-black navy with fine stars at the top, a cold light pooling at the bottom, and long
//   splinters of ice seen out of focus, each a flat facet that takes the light its own way, with no lines drawn.
// - The drapes (drape()): two sheets of silk on long curves, a far one in deep azure and the near one, the train,
//   falling from the top right and sweeping round to the bottom. Their folds rise to crisp creases with a satin
//   sheen, light shines through their middle, they're mottled with cerulean like watercolor on the white, glitter
//   with tiny crystals, and their edges fray into frost. They're see-through: their shadows let the night through.
//   Dim parts are always azure or cerulean, never a dim white, which would look grey.
// - The ribbons: a braid of three arching over the night and one looping round near the top right; long, thin bands of silk that twist as they go, so they narrow to a bright line where they turn
//   edge-on and widen into a pale, translucent sheet where they face you, with lit edges and a sheen across them,
//   in a faint cold glow. uFlow moves them; ShirayukiSky.tsx moves it only when you scroll or tick.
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
const vec3 MIST = vec3(0.28, 0.74, 1.0);   // the glow off the water

// Where p is along an arc around c of radius r that starts at angle a0 and runs one way round (dir 1 or -1): how
// far along it (x, in units of the screen's height) and how far off it (y)
vec2 arc(vec2 p, vec2 c, float r, float a0, float dir) {
  vec2 d = p - c;
  float a = (atan(d.y, d.x) - a0) * dir;
  a = mod(a + 1.0, TAU) - 1.0;
  return vec2(a * r, (length(d) - r) * dir);
}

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
  // Its cold glow in the air around it
  float glow = exp(-pow(dist / (0.03 + blur * 2.0), 2.0)) * ends;
  return vec4(col * cover + EDGE * glow * 0.05, 1.0 - cover * (0.15 + 0.2 * face));
}

// The ribbons, over bg: three braided together in a high arch over the night, parting and crossing as they go,
// and one alone curling round in a loop near the top right, like the ribbons that loop round her in the reference
vec3 ribbons(vec2 p, vec3 bg, float aspect, float kk, float aa, float blur) {
  vec3 col = bg;
  // Narrower on a phone, where the screen's height is long for its width
  float thin = clamp(aspect, 0.62, 1.0);
  // The arch: x along it, y across it
  vec2 xy = arc(p, vec2(aspect * mix(0.62, 0.42, kk), mix(0.9, 1.02, kk)), mix(0.6, 0.86, kk), 3.2, 1.0);
  float x = xy.x;
  float y = xy.y;
  float len = mix(1.6, 2.5, kk);
  float k1 = 2.6;
  float k2 = 5.3;
  float yc = 0.05 * sin(k1 * x + 0.5 + uFlow) + 0.015 * sin(k2 * x + 1.9 - uFlow);
  float dyc = 0.05 * k1 * cos(k1 * x + 0.5 + uFlow) + 0.015 * k2 * cos(k2 * x + 1.9 - uFlow);
  // How far apart the three are: close at the start, fanning out as they trail
  float fan = 0.008 + 0.045 * smoothstep(0.0, len, x);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float kk = 3.1 + fi * 1.7;
    float ph = fi * 2.3 + 0.7;
    float off = (fi - 1.0) * fan + fan * 0.9 * sin(kk * x + ph + uFlow * (fi - 1.0));
    float doff = fan * 0.9 * kk * cos(kk * x + ph + uFlow * (fi - 1.0));
    float l = len * (0.78 + 0.11 * fi);
    vec4 r = silk(x, y - yc - off, dyc + doff, l, (0.0095 - fi * 0.002) * thin, vec2(6.0 + fi * 2.5, fi * 1.9), aa, blur);
    col = col * r.a + r.rgb;
  }
  // The loop: round once and trailing off
  xy = arc(p, vec2(aspect - mix(0.16, 0.42, kk), mix(0.17, 0.3, kk)), mix(0.085, 0.2, kk), 1.2, -1.0);
  x = xy.x;
  yc = 0.025 * sin(6.0 * x + 2.2 + uFlow) + 0.008 * sin(13.0 * x + 0.4 - uFlow);
  dyc = 0.025 * 6.0 * cos(6.0 * x + 2.2 + uFlow) + 0.008 * 13.0 * cos(13.0 * x + 0.4 - uFlow);
  vec4 r = silk(x, xy.y - yc, dyc, mix(0.46, 1.12, kk), 0.007 * thin, vec2(7.5, 0.6), aa, blur);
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

// Shattered ice: which shard p is in, as a Voronoi pattern. Returns how far p is from the shard's nearest edge (x),
// a number for the shard (y) and where p is from the shard's middle (zw), so each can be shaded as a flat facet.
vec4 shard(vec2 x) {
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
  // The distance to the nearest edge: to the line halfway between this shard's middle and each neighbour's
  md = 8.0;
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 g = mg + vec2(float(i), float(j));
      vec2 r = g + hash2(n + g) - f;
      vec2 e = r - mr;
      if (dot(e, e) > 0.00001) md = min(md, dot(0.5 * (mr + r), normalize(e)));
    }
  }
  return vec4(md, hash1(n + mg), -mr);
}

// The night behind it all: near-black navy at the top, with a cold light pooling at the bottom as if the ground
// were ice lit from below, and through it, fractured ice like the frozen ground behind her in the reference, made
// abstract and seen out of focus: long splinters of ice, each a flat facet tilted its own way, so each takes the
// light a little differently. No lines are drawn between them; the fracture shows only where one facet's light
// meets the next's, softened as if by haze, and as a glint along the edges that face the light. It fades out toward
// the top, where the night is clear and starry. As the ribbons ripple (uFlow), the light swings round and the
// facets catch it one after another.
vec3 sky(vec2 p, float aspect, float aa) {
  vec3 c = mix(vec3(0.0004, 0.0009, 0.0026), vec3(0.001, 0.005, 0.017), smoothstep(0.0, 1.0, p.y));
  // The light at the bottom, under where the long drape's train falls
  vec2 fd = (p - vec2(aspect * 0.42, 1.12)) / vec2(max(aspect, 0.7) * 0.75, 0.42);
  float pool = exp(-dot(fd, fd));
  c += vec3(0.006, 0.05, 0.14) * pool;

  // The splinters: the screen turned to lean with the drapes and stretched, so they're long and sharp
  vec2 q = p - vec2(aspect * 0.5, 0.5);
  q = mat2(0.85, 0.53, -0.53, 0.85) * q;
  vec2 st = vec2(1.6, 4.4);
  vec4 sh = shard(q * st + 4.0);
  // How much ice shows: little at the top, most low down and where the light pools
  float ice = smoothstep(-0.1, 0.9, p.y) * (0.55 + 0.45 * pool);
  vec2 L = vec2(cos(0.7 + 0.5 * sin(uFlow)), sin(0.7 + 0.5 * sin(uFlow)));
  vec2 tilt = hash2(vec2(sh.y * 91.0, 3.0)) - 0.5;
  float face = clamp(0.5 + dot(tilt, L) * 2.0 + dot(tilt, sh.zw) * 0.8, 0.0, 1.0);
  // Soft where facets meet: each fades a little into its edge, as if out of focus
  float soft = smoothstep(0.0, 0.07, sh.x);
  face *= 0.75 + 0.25 * soft;
  c += mix(vec3(0.0, 0.0, 0.001), vec3(0.01, 0.075, 0.2), face * face) * ice;
  // A glint along the edges of the facets that face the light, fading along the edge
  float glint = exp(-sh.x / 0.02) * smoothstep(0.55, 0.95, face);
  c += MIST * glint * 0.14 * ice;
  return c;
}

// The dress's colors, from its deepest shadow to its brightest white, sampled from the reference: v is 0 to 1
vec3 dress(float v) {
  vec3 c0 = vec3(0.001, 0.034, 0.085);
  vec3 c1 = vec3(0.078, 0.287, 0.571);
  vec3 c2 = vec3(0.162, 0.546, 0.947);
  vec3 c3 = vec3(0.412, 0.693, 0.922);
  vec3 c4 = vec3(0.70, 0.89, 1.0);
  v = clamp(v, 0.0, 1.0) * 4.0;
  if (v < 1.0) return mix(c0, c1, v);
  if (v < 2.0) return mix(c1, c2, v - 1.0);
  if (v < 3.0) return mix(c2, c3, v - 2.0);
  return mix(c3, c4, v - 3.0);
}

// A drape: a long sheet of ice silk sweeping through the night, like the dress's train with no one in it. xy is
// where this pixel is along its path (arc()); it runs for len, swelling from half-width w0 to w1 with a long slow bend in it. Across it run soft
// folds, each lit along its crest like satin, colored from the dress's shadows to its whites, with a watercolor
// mottle and fine glitter through the pale parts. Its edges don't stop: they fray into frost. It's see-through, the
// darker folds most of all. Returns its light (rgb) and how much of what's behind it shows through (a).
vec4 drape(vec2 xy, float len, float w0, float w1, float bend, float seed, float tone, float gain) {
  float x = xy.x;
  float y = xy.y;
  float t = x / len;
  if (t < -0.2 || t > 1.2) return vec4(0.0, 0.0, 0.0, 1.0);
  float yc = bend * sin(t * 3.0 + seed) + 0.025 * sin(x * 3.6 + seed * 2.0 + uFlow);
  float hw = mix(w0, w1, smoothstep(0.0, 1.0, t)) * (1.0 + 0.12 * sin(x * 2.6 + seed + uFlow));
  float dy = y - yc;
  float s = dy / hw;
  float as = abs(s);
  // Past where its frost and glow have faded, nothing to draw
  if (as > 2.6) return vec4(0.0, 0.0, 0.0, 1.0);
  // It fades in from nothing at the start and trails away at the end
  float ends = smoothstep(-0.05, 0.2, t) * smoothstep(1.1, 0.6, t);

  // The folds: running along it, gathering and spreading slowly as they go, rippling when uFlow moves. u is across
  // the cloth, bent a little by a slow warp, so the folds are long clean curves rather than parallel stripes.
  float warp = fbm(vec2(x * 0.9 + seed, s * 0.3 + seed)) - 0.5;
  float u = s + warp * 0.55 + 0.12 * sin(x * 2.1 + seed + uFlow);
  float q = u * 11.0 + 0.8 * sin(x * 1.4 - seed);
  // Each fold rises to a sharp crease and rolls away from it into shadow, so the folds read as crisp lines with
  // soft light between them, the way the reference's dress is drawn
  float f = fract(q / TAU);
  float lit = smoothstep(0.0, 0.05, f) * (1.0 - f * 0.85);
  // The crease itself catches a thin bright sheen, like satin
  float sheen = smoothstep(0.0, 0.03, f) * exp(-f * 30.0);
  // A finer fold over it here and there, where the silk lies over itself
  float over = smoothstep(0.55, 0.8, noise(vec2(x * 1.7 + seed, u * 1.3)));
  float fine = pow(0.5 + 0.5 * sin(u * 15.0 + x * 0.8 + seed), 14.0) * over * lit;

  // Watercolor in the cloth: soft patches of cerulean through the white, like the reference's dress
  vec2 tp = vec2(x * 8.0, dy * 11.0) + seed;
  float mottle = fbm(tp + vec2(fbm(tp * 0.5 + 3.0) * 1.4, 0.0));
  float blot = smoothstep(0.48, 0.62, mottle);
  // Brightest along its middle, as if lit through
  float core = 1.0 - smoothstep(0.1, 1.0, as);
  // Where it trails away it deepens to azure as it fades, rather than going grey as a dim white would
  tone -= (1.0 - ends) * 0.45;
  float v = tone + 0.62 * lit + 0.2 * core - 0.3 * blot * lit + sheen * 0.3;
  // Its light: white on the near drape, cerulean on the far one, which is deeper in the haze
  vec3 hi = mix(dress(0.55), vec3(0.8, 0.95, 1.0), smoothstep(-0.2, 0.1, tone));
  vec3 cloth = dress(v) + hi * (sheen * 0.7 + fine * 0.35);

  // Glitter: tiny frost crystals catching the light, in the pale parts
  vec2 gp = vec2(x, dy) * 240.0;
  vec2 gid = floor(gp);
  vec2 gf = fract(gp) - 0.5 + (hash2(gid + seed) - 0.5) * 0.6;
  float glit = step(0.9, hash1(gid + seed * 3.1)) * exp(-dot(gf, gf) * 60.0) * smoothstep(0.45, 0.8, v) * (0.4 + 0.6 * hash1(gid + 2.0));
  cloth += hi * glit;

  // Its edge frays: the cloth thins out over a soft margin, and beyond it a few crystals of frost drift off it
  float side = s < 0.0 ? -1.0 : 1.0;
  float rim = 0.88 + 0.1 * (noise(vec2(x * 5.0, side * 5.0 + seed)) - 0.5) * 2.0;
  float body = (1.0 - smoothstep(rim - 0.5, rim, as)) * ends;
  vec2 dp = vec2(x, dy) * 110.0;
  vec2 did = floor(dp);
  vec2 df = fract(dp) - 0.5 + (hash2(did + 7.0 + seed) - 0.5) * 0.6;
  float dust = step(0.96, hash1(did + 13.0 + seed)) * exp(-dot(df, df) * 40.0)
    * exp(-max(as - rim + 0.1, 0.0) * 3.0) * smoothstep(2.2, 1.2, as) * smoothstep(rim - 0.4, rim, as) * ends;
  // A hem of light along it, fading in and out along its length
  float hem = exp(-pow((as - rim + 0.06) * hw / 0.0025, 2.0)) * ends * smoothstep(0.35, 0.7, noise(vec2(x * 3.0, side + seed)));

  // See-through: the pale folds hold their light, the shadows let the night through
  float cover = body * (0.06 + 0.74 * pow(lit, 1.4) + 0.2 * sheen);
  vec3 light = cloth * cover;
  // Light passing through it: a glow along its middle, white where it's brightest, as if the silk were lit from
  // within
  float through = exp(-pow(u * 1.5, 2.0)) * ends * (0.6 + 0.4 * lit);
  light += mix(dress(0.6), vec3(0.75, 0.93, 1.0), smoothstep(-0.2, 0.1, tone)) * through * 0.3;
  // (the hem is cerulean: a thin line of dim white would look grey)
  light += hi * dust * 0.35 + dress(0.5) * hem * 0.7;
  // A cold glow in the air around it
  light += vec3(0.02, 0.17, 0.5) * exp(-pow(max(as - 0.5, 0.0) * hw / 0.07, 2.0)) * ends * 0.12;
  return vec4(light * gain, 1.0 - cover * gain);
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

  // How big the drapes are drawn: narrower on a tall screen like a phone's. kk runs from 0 on a phone to 1 on a
  // wide screen, for laying them out.
  float k = clamp(aspect / 1.3, 0.45, 1.0);
  float kk = (k - 0.45) / 0.55;

  // ---------- The night ----------
  vec3 col = sky(p, aspect, aa);
  // Dust: fine stars, some cyan, sliding a touch as the page scrolls
  vec2 sp = (px + vec2(0.0, -uDrift / 2400.0 * 36.0)) / 6.0;
  vec2 sid = floor(sp);
  if (hash1(sid) < 0.07) {
    vec2 sc = 0.25 + 0.5 * hash2(sid);
    float sd = length(fract(sp) - sc) * 6.0;
    col += mix(ICE, MIST, hash1(sid + 9.0)) * (1.0 - smoothstep(0.2, 1.1 + cssPx * 0.5, sd)) * pow(hash1(sid + 4.0), 3.0) * 0.4;
  }

  // ---------- The drapes, far to near ----------
  // Far: a faint sheet rising from the bottom left in a long curve, deep azure in the haze
  vec4 d = drape(arc(p, mix(vec2(aspect + 0.6, 1.4), vec2(aspect * 0.95, 1.75), kk), mix(1.2, 1.45, kk), mix(3.48, 3.35, kk), 1.0),
    mix(1.4, 1.9, kk), 0.04 * k, 0.16 * k, 0.04, 2.0, -0.32, 0.6);
  col = col * d.a + d.rgb;
  // Near: the train, falling from the top right and sweeping round and down to the bottom, widest at its end
  d = drape(arc(p, mix(vec2(-0.5, 0.12), vec2(aspect * 0.3, -0.42), kk), mix(1.0, 1.25, kk), mix(-0.22, -0.15, kk), 1.0), mix(1.7, 2.4, kk),
    0.03 * k, 0.26 * k, 0.05, 5.0, 0.12, 1.0);
  col = col * d.a + d.rgb * (1.0 + uFlare * 0.8);

  // ---------- Frost lying at the bottom, where the light pools ----------
  float fh = (1.0 - p.y) / 0.16;
  col += MIST * exp(-fh * fh) * 0.07;

  // ---------- The ribbons ----------
  col = ribbons(p, col, aspect, kk, aa, 0.0);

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
  // In the column, light is rolled off so it never reaches the ceiling, L / (1 + L / ceiling): the dark sky is
  // barely touched, and brighter things stay brighter than dimmer ones, so a ribbon keeps its lit edges and the
  // drapes their folds. Beside the page only the very brightest is rolled off, past 70%.
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float Lk = L < 0.7 ? L : 0.7 + 0.3 * (1.0 - exp(-(L - 0.7) / 0.3));
  // (exposed a little darker first, so the drapes' folds keep apart)
  float Le = L * 0.6;
  float Lc = mix(Le / (1.0 + Le / uCeil), Lk, hot);
  col *= Lc / max(L, 1e-6);
  // What was dimmed most turns sapphire at the same brightness: blue adds little to luminance, so the ribbons and
  // snow can still glow there without costing the text any contrast
  vec3 sapphire = vec3(0.03, 0.22, 1.0);
  float squeezed = clamp((L - Lc) / max(L, 1e-6), 0.0, 1.0);
  col = mix(col, sapphire * (Lc / dot(sapphire, vec3(0.2126, 0.7152, 0.0722))), smoothstep(0.2, 0.85, squeezed) * 0.9);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13) * 100.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
