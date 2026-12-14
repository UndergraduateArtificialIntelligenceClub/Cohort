// The Bat Flock theme's night (BatFlockSky.tsx), drawn by the graphics card behind the flock. One pass, no textures.
//
// From the back to the front:
// - The sky: near-black violet overhead, deepening to a dusky violet glow low down, with a faint Milky Way (dust,
//   dark lanes and a thicker scatter of stars) away from the moon, and stars that twinkle a little.
// - The moon (uMoon): a real one, not a disc. Its surface is a height map of craters at four sizes (bowls, rims,
//   central peaks), lit from a little to one side so they stand out and a thin shadow crescent shows at its edge,
//   with dark seas, two bright craters whose rays splash across it, and a lavender halo around it.
// - Thin clouds drifting slowly across, thickest at the moon's height: where they pass in front of it they dim it
//   and their edges light up silver, and faint ones near it carry a ring of light (the halo ice clouds make).
// - Three misty ridges along the bottom, the nearest a black line of fir trees, with violet mist drifting in the
//   valleys between them. The bats rise out of these woods.
// - The flock's light (uLight): violet light that swells while a flock flies, lighting the clouds and mist it
//   reaches more than the empty sky.
// Where text sits (the page's column, uCol), everything is held under uCeil relative luminance, so the theme's text
// keeps 4.5:1 (batflock.css). The moon is turned down to fit as a whole rather than clipped, so its craters still
// show: it shines at full strength only when all of it hangs in the margin beside the page (uMoonHot). Colors are
// worked out in linear light and turned into sRGB at the end, with a little dither so the dark gradients don't band.
//
// scripts/make-batflock.py reads this file to draw the shop card, so keep these as plain template strings.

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

uniform vec2 uRes;      // the canvas, in its own pixels
uniform vec2 uCss;      // the same, in CSS pixels
uniform float uT;       // seconds: the clouds and mist drift, the stars twinkle
uniform vec2 uCol;      // the text column's left and right edge, CSS pixels
uniform float uCeil;    // brightest relative luminance allowed in the column
uniform float uHot;     // 1 normally; 0 makes the margins as dim as the column
uniform vec3 uMoon;     // the moon's centre and radius, CSS pixels from the top left
uniform float uMoonHot; // 0 to 1: how far all of the moon is out in the margin, so it can shine at full strength
uniform vec4 uLight;    // the flock's light: x, y, radius (CSS pixels) and strength (0 to 1)
varying vec2 v;

float hash1(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec2 hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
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
  for (int i = 0; i < 5; i++) {
    s += a * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}

float fbm3(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + vec2(5.3, 1.1);
    a *= 0.5;
  }
  return s / 0.875;
}

// ---------- The moon ----------

// One size of crater: a Voronoi grid with at most one crater per cell (some cells are empty), each a bowl sunk
// below the ground with a raised rim, the bigger ones with a peak in the middle. Returns the height.
float craters(vec2 p, float seed, float fill) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float h = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 c = i + g + seed;
      if (hash1(c * 1.37) > fill) continue;
      float rad = mix(0.16, 0.46, hash1(c * 2.11) * hash1(c * 2.11));
      float d = length(g + hash2(c) * 0.8 + 0.1 - f) / rad;
      if (d > 1.9) continue;
      float bowl = d < 1.0 ? d * d - 1.0 : 0.0;
      float rim = exp(-(d - 1.0) * (d - 1.0) * 14.0);
      float peak = exp(-d * d * 60.0) * step(0.3, rad);
      h += (bowl * 0.9 + rim * 0.5 + peak * 0.35) * rad;
    }
  }
  return h;
}

// The surface's height at s (a map of the facing half: longitude times cos(latitude), latitude). In the seas (sea
// near 1) lava has flooded all but the biggest craters, so the ground there is smooth.
float moonHeight(vec2 s, float sea) {
  float flood = 1.0 - 0.85 * sea;
  return craters(s * 1.6, 3.0, 0.45) * 1.25
    + craters(s * 4.1, 11.0, 0.5) * 0.55 * (1.0 - 0.6 * sea)
    + craters(s * 9.5, 23.0, 0.55) * 0.26 * flood
    + craters(s * 22.0, 41.0, 0.6) * 0.1 * flood
    + (noise(s * 46.0) - 0.5) * 0.012 * flood;
}

// One sea: an old impact basin flooded with dark lava, roughly round, its shore ragged
float basin(vec2 s, vec2 c, float r, float ragged) {
  float d = length((s - c) * vec2(1.0, 1.12)) + (fbm3(s * 5.0 + c * 7.0) - 0.5) * ragged;
  return smoothstep(r + 0.07, r - 0.11, d);
}

// Where the seas are (0 to 1) and how dark each is: mostly on the upper half and the left, like the moon's own
// near side. Not a copy of it, just the same kind of layout.
vec2 moonSea(vec2 s) {
  float a = basin(s, vec2(-0.42, 0.5), 0.36, 0.22);
  float b = basin(s, vec2(0.12, 0.42), 0.2, 0.16);
  float c = basin(s, vec2(0.42, 0.12), 0.24, 0.24);
  float d = basin(s, vec2(0.86, 0.3), 0.12, 0.08);
  float e = basin(s, vec2(0.48, -0.32), 0.14, 0.2);
  float f = basin(s, vec2(-0.12, 0.08), 0.13, 0.2);
  // A wide, shapeless ocean down the left side
  float ocean = smoothstep(0.5, 0.6, fbm(s * 1.6 + 2.0) + (-s.x - 0.45) * 0.5 + (0.3 - abs(s.y - 0.1)) * 0.2);
  float sea = max(max(max(a, b), max(c, d)), max(max(e, f), ocean));
  // The darkest seas are the round ones in the middle; the ocean and the small ones are a paler grey
  float dark = max(max(a * 0.9, b), c * 0.95) + 0.75 * max(max(d, e), max(f, ocean)) * (1.0 - max(max(a, b), c));
  return vec2(sea, clamp(dark, 0.0, 1.0));
}

// A bright young crater's rays: thin streaks splashing out from c in every direction, fading with distance
float rays(vec2 s, vec2 c, float reach) {
  vec2 d = s - c;
  float r = length(d);
  float a = atan(d.y, d.x);
  float streak = pow(noise(vec2(a * 14.0, c.x * 31.0)), 6.0) * 0.8 + pow(noise(vec2(a * 31.0, c.y * 17.0)), 9.0) * 0.6;
  float fall = exp(-r / reach) * smoothstep(0.015, 0.06, r);
  // The crater itself: a bright little bowl with a halo of splashed ground around it
  float glow = exp(-r * r / (0.002 * reach * 4.0));
  return streak * fall * (0.65 + 0.35 * noise(s * 30.0)) + glow * 0.9;
}

// The moon's color at m (its centre at 0, edge at 1; y down), lit from light. Linear, up to about 0.75 luminance.
vec3 moonColor(vec2 m, vec3 light) {
  float z = sqrt(max(0.0, 1.0 - dot(m, m)));
  vec3 n = vec3(m.x, -m.y, z);
  float lat = asin(clamp(n.y, -1.0, 1.0));
  vec2 s = vec2(atan(n.x, n.z) * cos(lat), lat) + vec2(0.31, 0.07);

  // The slope of the ground, from the height map's differences, tilting the sphere's own normal
  vec2 seas = moonSea(s - vec2(0.31, 0.07));
  float sea = seas.x;
  float e = 0.004;
  float h0 = moonHeight(s, sea);
  float hx = moonHeight(s + vec2(e, 0.0), sea);
  float hy = moonHeight(s + vec2(0.0, e), sea);
  vec2 g = vec2(hx - h0, hy - h0) / e;
  vec3 nb = normalize(n - vec3(g.x, g.y, 0.0) * 0.055);

  float alb = mix(0.9, 0.44, sea * mix(0.75, 1.0, seas.y));
  // Lava of different ages: some parts of a sea darker than others
  alb *= 1.0 - 0.18 * sea * smoothstep(0.35, 0.7, fbm(s * 3.2 + 5.0));
  alb *= 0.9 + 0.2 * fbm(s * 9.0);
  // Crater rims and fresh small craters are brighter than the ground around them
  alb += clamp(h0, 0.0, 0.3) * 0.5 * (1.0 - sea * 0.6);
  // Two young craters splash bright rays across the face, one big in the south, one smaller in the north
  alb += 0.42 * rays(s, vec2(0.0, -0.66), 0.75) + 0.24 * rays(s, vec2(-0.25, 0.32), 0.4);

  // Lit mostly by how directly the sun hits the ground, with some of the flat look a real moon has (it stays bright
  // right to the edge), and a soft terminator where the shadow crescent starts
  float mu0 = max(dot(nb, light), 0.0);
  float ls = 2.0 * mu0 / (mu0 + max(z, 0.05));
  float shade = mix(mu0, ls * 0.62, 0.55) * smoothstep(-0.02, 0.12, dot(n, light));
  vec3 high = vec3(0.86, 0.84, 0.93);
  vec3 low = vec3(0.6, 0.6, 0.76);
  vec3 c = mix(high, low, sea) * alb * shade * 0.95;
  // The faint glow of the night side (earthshine), so the crescent in shadow isn't a hole
  c += vec3(0.010, 0.010, 0.018) * alb * (1.0 - smoothstep(0.0, 0.15, dot(n, light)));
  return c;
}

// ---------- The ground ----------

// A ridgeline from 0 to 1 along x: rounded hills with sharper crests riding on them
float ridge(float x, float seed) {
  float h = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    float n = noise(vec2(x, seed + float(i) * 7.3));
    h += a * mix(n, 1.0 - abs(2.0 * n - 1.0), step(1.5, float(i)));
    x *= 2.13;
    a *= 0.48;
  }
  return clamp((h - 0.28) * 1.7, 0.0, 1.0);
}

// Fir trees along a ridge: how much of this pixel is tree (0 to 1). base is the ridge's top here, w a tree's width.
// Each fir is a stack of tiers, wide at the bottom of each and narrowing up to the next, to a spike on top. The wood
// thins out in places into clearings.
float firs(vec2 px, float base, float w, float aa) {
  float c = floor(px.x / w);
  float hit = 0.0;
  for (int k = -2; k <= 2; k++) {
    float cc = c + float(k);
    float r = hash1(vec2(cc, 3.1));
    float wood = smoothstep(0.32, 0.55, noise(vec2(cc * 0.045, 7.0)));
    if (r > 0.1 + 0.9 * wood) continue;
    float cx = (cc + 0.5 + (hash1(vec2(cc, 5.7)) - 0.5) * 0.7) * w;
    float th = w * mix(2.0, 4.6, hash1(vec2(cc, 8.3))) * (0.6 + 0.6 * wood);
    float u = base + w * 0.5 - px.y;
    if (u < 0.0 || u > th) continue;
    float up = u / th;
    float tier = fract(up * mix(4.0, 6.0, r) + r);
    float hw = w * mix(0.7, 1.05, r) * (1.0 - up) * (0.5 + 0.5 * (1.0 - tier)) + w * 0.06;
    hit = max(hit, smoothstep(hw + aa, hw - aa, abs(px.x - cx)));
  }
  return hit;
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  // This pixel, in CSS pixels from the top left, and how many CSS pixels one canvas pixel covers
  vec2 px = vec2(v.x, 1.0 - v.y) * uCss;
  float cssPx = uCss.x / uRes.x;
  float aa = max(1.0, cssPx);
  float H = uCss.y;
  float big = max(uCss.x, uCss.y);
  float y01 = px.y / H;

  vec2 mc = uMoon.xy;
  float mr = uMoon.z;
  float md = length(px - mc) / mr;
  // How far into the margins this pixel is: 0 in the column, 1 well outside it. Around a moon that hangs in the
  // margin (uMoonHot) it rises faster, so the moon and its glow can shine there even when the margin is narrow.
  float marginDist = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, marginDist);
  hot = max(hot, smoothstep(0.0, 70.0, marginDist) * uMoonHot * exp(-max(md - 1.0, 0.0) * 2.5)) * uHot;
  // How bright the moon and its light may be. Where text sits they're turned down to fit under the ceiling as a
  // whole, rather than clipped, so the craters and the clouds' lit edges still show. The moon's disc is one
  // brightness all over: full only when all of it hangs in the margin (uMoonHot, never more than hot is anywhere
  // on the disc). Its glow follows hot, so it brightens smoothly into the margin.
  float colGain = uCeil / 0.62;
  float moonGain = mix(colGain, 1.0, uMoonHot * uHot);
  float glowGain = mix(colGain, 1.0, hot);
  vec3 moonLight = vec3(0.6, 0.57, 0.88);

  // ----- The sky -----
  vec3 col = mix(vec3(0.0016, 0.0011, 0.0040), vec3(0.0060, 0.0028, 0.0150), smoothstep(0.1, 0.75, y01));
  // A dusky violet glow low down, behind the hills, rising a little in the middle of the screen
  float glowY = 0.78 - 0.05 * exp(-pow((px.x / uCss.x - 0.45) * 2.2, 2.0));
  col += vec3(0.024, 0.0075, 0.050) * exp(-pow(max(0.0, glowY - y01) * 3.6, 1.4)) * smoothstep(1.05, 0.6, y01);
  // Faint slow clouds of violet in the deep sky
  vec2 uv = px / big;
  col += vec3(0.0022, 0.0010, 0.0050) * smoothstep(0.4, 0.9, fbm3(uv * 2.4 + vec2(uT * 0.003, 0.0)));

  // The Milky Way: a band running down from the top on the far side from the moon, dust broken by dark lanes
  float mwSide = mc.x > uCss.x * 0.5 ? 1.0 : -1.0;
  vec2 a0 = vec2(uCss.x * (0.5 - 0.12 * mwSide), -0.05 * H);
  vec2 dir = normalize(vec2(-0.55 * mwSide, 1.0));
  vec2 rel = px - a0;
  float across = dot(rel, vec2(-dir.y, dir.x)) / (big * 0.11);
  float along = dot(rel, dir) / big;
  float band = exp(-across * across) * smoothstep(1.0, 0.25, along);
  vec2 mq = vec2(along * 6.0, across * 0.9);
  mq += vec2(fbm3(mq * 1.3 + 2.0), fbm3(mq * 1.3 + 7.0)) * 0.8;
  // Clumpy star clouds, broken by dark rifts of dust that wander along the middle
  float dust = fbm(mq + 3.0) * (0.55 + 0.9 * fbm3(mq * 3.5 + 1.0));
  float laneAt = across + (fbm3(vec2(along * 3.0, 1.0)) - 0.5) * 1.4;
  float lanes = smoothstep(0.46, 0.66, fbm(mq * 1.7 + 8.0)) * exp(-laneAt * laneAt * 1.2);
  float mw = band * (0.35 + dust) * (1.0 - 0.8 * lanes);
  col += vec3(0.0075, 0.0058, 0.016) * mw;

  // Stars: two scatters, a thicker one in the Milky Way. Most are faint; they fade low down, near the moon and
  // behind clouds (below), and each twinkles at its own pace.
  float starVis = smoothstep(0.82, 0.35, y01) * smoothstep(1.6, 5.5, md);
  vec3 stars = vec3(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float cell = layer == 0 ? 26.0 : 11.0;
    float keep = layer == 0 ? 0.5 : 0.55 * band * (0.4 + dust);
    vec2 ci = floor(px / cell);
    float r = hash1(ci + float(layer) * 17.0);
    if (r < keep) {
      vec2 at = (ci + 0.2 + 0.6 * hash2(ci + float(layer) * 31.0)) * cell;
      float b = pow(hash1(ci * 1.7 + 5.0), layer == 0 ? 7.0 : 4.0);
      float size = max(0.55 + 1.1 * b, 0.75 * cssPx);
      float d = length(px - at);
      float tw = 0.75 + 0.25 * sin(uT * (0.8 + 2.4 * r) + r * 61.0);
      vec3 tint = mix(vec3(0.78, 0.82, 1.0), vec3(1.0, 0.86, 0.8), hash1(ci + 9.0));
      stars += tint * exp(-d * d / (size * size)) * (0.02 + b * 0.5) * tw * (layer == 0 ? 1.0 : 0.6);
    }
  }

  // ----- The clouds -----
  // Long thin strands, stretched sideways and warped, drifting slowly; thickest at the moon's height and in a lower
  // bank above the hills, with the sky mostly clear between
  vec2 cq = vec2(px.x / 640.0 - uT * 0.004, px.y / 240.0);
  vec2 warp = vec2(fbm3(cq * 0.8 + vec2(0.0, uT * 0.002)), fbm3(cq * 0.8 + 4.3)) - 0.5;
  float raw = fbm(cq + warp * 1.3 + vec2(2.0, 0.0));
  // Billowed, torn edges: finer warped noise eats into them
  raw += (fbm3(cq * 3.6 + warp * 2.5 + 9.0) - 0.5) * 0.2;
  float atMoon = exp(-pow((px.y - mc.y - mr * 0.4) / (H * 0.16), 2.0));
  float lowBank = exp(-pow((y01 - 0.62) / 0.1, 2.0)) * 0.7;
  float cover = clamp(atMoon + lowBank + 0.12, 0.0, 1.0);
  float dens = smoothstep(0.53, 0.78, raw + (cover - 0.6) * 0.3) * cover;

  col += stars * starVis * (1.0 - dens) * (1.0 - smoothstep(0.0, 0.004, col.b) * 0.3);

  // The moon's glow on the sky: a tight bright halo and a wide soft one
  float near = max(md - 1.0, 0.0);
  float halo = exp(-near * 3.6) * 0.1 + exp(-near * 1.1) * 0.018 + exp(-md * 0.22) * 0.007;
  // Turned down in the column, the halo keeps more of its strength than the moon does, so the moon still glows
  col += moonLight * halo * mix(glowGain * 2.6, glowGain, hot) * (1.0 - dens * 0.4);

  // The moon itself, lit from a little right of and above where you stand
  if (md < 1.02) {
    vec2 m = (px - mc) / mr;
    m *= min(1.0, 0.999 / max(length(m), 1e-4));
    vec3 surf = moonColor(m, normalize(vec3(0.42, 0.22, 0.88)));
    float disc = smoothstep(1.0, 1.0 - 1.5 * aa / mr, md);
    // A thin brighter rim where the light grazes the edge, then the halo outside
    // Turned down, it takes on more lavender (blue adds little to luminance, so it can look brighter for the same
    // contrast), so it reads as moonlight through violet haze rather than grey stone
    surf = mix(surf * vec3(0.96, 0.84, 1.6), surf, uMoonHot * uHot);
    col = mix(col, surf * moonGain + moonLight * 0.04 * moonGain, disc);
  }

  // Clouds over the moon and sky: they dim what's behind them, and light up where the moon is behind them, most
  // at their thin edges (the silver lining), with a ring of light (the 22 degree halo) in the faint ones near it
  float lit = exp(-near * 1.8) + exp(-near * 0.45) * 0.12 + 0.02;
  float edge = clamp(dens * (1.0 - dens) * 4.0, 0.0, 1.0);
  float onDisc = smoothstep(1.03, 0.97, md);
  col *= 1.0 - mix(0.6, 0.45, onDisc) * dens;
  col += moonLight * glowGain * (dens * 0.14 + edge * 0.5) * lit * 0.5 * (1.0 - 0.75 * onDisc);
  // Low clouds catch the violet glow from below
  col += vec3(0.010, 0.004, 0.022) * dens * smoothstep(0.3, 0.75, y01);
  float ringR = 4.4;
  float ring = exp(-pow((md - ringR) / 0.22, 2.0));
  col += mix(vec3(0.7, 0.45, 0.5), vec3(0.45, 0.55, 1.0), smoothstep(ringR - 0.25, ringR + 0.25, md)) * ring * dens * 0.004 * glowGain / colGain;

  // ----- The ground: three ridges, each nearer one darker, with mist between -----
  float ground = H * (uCss.x < 700.0 ? 0.8 : 0.79);
  float sc = max(uCss.x, 900.0);
  float drift = uT * 0.012;

  // The far ridge: soft, its color mostly the glowing air in front of it
  float farTop = ground - H * 0.035 - H * 0.13 * ridge(px.x / (sc * 0.42) + 1.3, 1.0);
  float far = smoothstep(farTop - aa, farTop + aa, px.y);
  vec3 farCol = vec3(0.0105, 0.0045, 0.024) + moonLight * 0.0025;
  col = mix(col, farCol, far);
  float mist1 = smoothstep(0.38, 0.72, fbm3(vec2(px.x / 380.0 - drift, px.y / 46.0)));
  col += vec3(0.016, 0.0065, 0.036) * mist1 * exp(-pow((px.y - (farTop + H * 0.07)) / (H * 0.05), 2.0)) * far;

  // The middle ridge
  float midTop = ground + H * 0.035 - H * 0.1 * ridge(px.x / (sc * 0.27) + 7.9, 2.0);
  float mid = smoothstep(midTop - aa, midTop + aa, px.y);
  col = mix(col, vec3(0.0052, 0.0022, 0.012), mid);
  float mist2 = smoothstep(0.35, 0.75, fbm3(vec2(px.x / 300.0 + drift * 1.4, px.y / 38.0) + 6.0));
  col += vec3(0.014, 0.0055, 0.032) * mist2 * exp(-pow((px.y - (midTop + H * 0.055)) / (H * 0.04), 2.0)) * mid;

  // The near ridge, black, with a wood of firs along it
  float nearTop = ground + H * 0.1 - H * 0.07 * ridge(px.x / (sc * 0.19) + 3.1, 3.0);
  float tw = max(5.0, H * 0.0105);
  float wood = max(smoothstep(nearTop - aa, nearTop + aa, px.y), firs(px, nearTop, tw, aa));
  col = mix(col, vec3(0.0016, 0.0009, 0.0034), wood);
  // Mist curling around the foot of the trees
  float mist3 = smoothstep(0.42, 0.8, fbm3(vec2(px.x / 260.0 - drift * 2.0, px.y / 30.0) + 2.0));
  col += vec3(0.011, 0.0045, 0.026) * mist3 * exp(-pow((px.y - (nearTop + H * 0.03)) / (H * 0.03), 2.0));

  // ----- The flock's light -----
  // Violet light swelling where the flock comes from; it lights mist and clouds more than the empty sky
  float ld = length(px - uLight.xy) / max(uLight.z, 1.0);
  float fl = uLight.w * exp(-ld * ld * 1.4);
  float catchers = 0.45 + 1.4 * dens + 0.9 * (mist1 * far + mist2 * mid + mist3) * (1.0 - wood * 0.7);
  col += vec3(0.034, 0.010, 0.085) * fl * catchers;

  // A gentle darkening toward the corners
  vec2 cv = v - 0.5;
  col *= 1.0 - 0.28 * dot(cv, cv);

  float ceil = mix(uCeil, 1.0, hot);
  // Hold the light under the ceiling: past 70% of it, it bends smoothly toward it instead of clipping
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float knee = ceil * 0.7;
  float Lc = L < knee ? L : knee + (ceil - knee) * (1.0 - exp(-(L - knee) / (ceil - knee)));
  col *= Lc / max(L, 1e-6);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13)) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
