// The Bat Flock theme's night (BatFlockSky.tsx), drawn by the graphics card behind the flock. No textures.
//
// From the back to the front:
// - The sky: near-black violet overhead, with violet light rising from the bottom of the screen, a faint Milky Way
//   (dust, dark lanes and a thicker scatter of stars) away from the moon, and stars that twinkle a little.
// - The moon (uMoon): small, ashen and a little ominous, a waning gibbous lit from the side, so most of it is lit
//   and a deep shadow eats into one edge, with the faint glow of earthshine on the dark side. Its surface is
//   craters at five sizes, most of them old and worn down, a few young ones with sharp bright rims and a splash of
//   bright ground around them; dark seas of old lava, darker and lighter in places, with only the biggest craters
//   showing through; mottled highlands; and one young crater whose long thin rays streak across the face. A dim,
//   hazy corona hangs around it.
// - Thin clouds drifting slowly across, thickest at the moon's height: where they pass in front of it they dim it
//   and their edges light up, and faint ones near it carry a ring of light (the halo ice clouds make).
// - No ground: it's sky all the way down, so it stays a backdrop rather than a scene.
// - The flock's light (uLight): violet light that swells while a flock flies, lighting the clouds it reaches more
//   than the empty sky.
//
// SKY_FS draws the whole window at about half a million pixels, stretched to fit, which would leave a moon soft.
// So the moon's disc is drawn again by MOON_FS, on a small canvas of its own over that spot at the screen's full
// sharpness, with the same clouds and light over it; SKY_FS then leaves the disc out (uMoonSurface 0). The shop
// card has no second canvas, so it draws the moon in SKY_FS (uMoonSurface 1).
//
// Where text sits (the page's column, uCol), everything is held under uCeil relative luminance, so the theme's text
// keeps 4.5:1 (batflock.css). The moon is turned down to fit as a whole rather than clipped, so its craters still
// show: it shines at full strength only when all of it hangs in the margin beside the page (uMoonHot). Colors are
// worked out in linear light and turned into sRGB at the end, with a little dither so the dark gradients don't band.
//
// scripts/make-batflock.py reads this file to draw the shop card, so keep these as plain template strings and the
// exported ones built only from the ones above them.

export const VS = `
attribute vec2 p;
varying vec2 v;
void main() {
  v = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

// What both passes share: the uniforms, noise, the clouds, the flock's light and the ceiling
const COMMON = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;      // the canvas, in its own pixels
uniform vec2 uCss;      // the window, in CSS pixels
uniform float uT;       // seconds: the clouds drift, the stars twinkle
uniform vec2 uCol;      // the text column's left and right edge, CSS pixels
uniform float uCeil;    // brightest relative luminance allowed in the column
uniform float uHot;     // 1 normally; 0 makes the margins as dim as the column
uniform vec3 uMoon;     // the moon's centre and radius, CSS pixels from the top left
uniform float uMoonHot; // 0 to 1: how far all of the moon is out in the margin, so it can shine at full strength
uniform vec4 uLight;    // the flock's light: x, y, radius (CSS pixels) and strength (0 to 1)
varying vec2 v;

// The moon's brightest (relative luminance) at full strength, and the color of its light
const float MOON_PEAK = 0.5;
const vec3 MOON_LIGHT = vec3(0.58, 0.54, 0.8);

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

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// How thick the cloud is at px (0 to 1): long thin strands, stretched sideways and warped, drifting slowly;
// thickest at the moon's height and in a lower bank, with the sky mostly clear between
float cloudAt(vec2 px) {
  vec2 cq = vec2(px.x / 640.0 - uT * 0.004, px.y / 240.0);
  vec2 warp = vec2(fbm3(cq * 0.8 + vec2(0.0, uT * 0.002)), fbm3(cq * 0.8 + 4.3)) - 0.5;
  float raw = fbm(cq + warp * 1.3 + vec2(2.0, 0.0));
  // Billowed, torn edges: finer warped noise eats into them
  raw += (fbm3(cq * 3.6 + warp * 2.5 + 9.0) - 0.5) * 0.2;
  float atMoon = exp(-pow((px.y - uMoon.y - uMoon.z * 0.6) / (uCss.y * 0.13), 2.0));
  float lowBank = exp(-pow((px.y / uCss.y - 0.62) / 0.1, 2.0)) * 0.7;
  float cover = clamp(atMoon + lowBank + 0.12, 0.0, 1.0);
  return smoothstep(0.53, 0.78, raw + (cover - 0.6) * 0.3) * cover;
}

// How far into the margins px is: 0 in the column, 1 well outside it. Around a moon that hangs in the margin
// (uMoonHot) it rises faster, so the moon and its glow can shine there even when the margin is narrow.
float hotAt(vec2 px, float md) {
  float marginDist = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, marginDist);
  return max(hot, smoothstep(0.0, 70.0, marginDist) * uMoonHot * exp(-max(md - 1.0, 0.0) * 2.5)) * uHot;
}

// Light from clouds lit by the moon behind them, most at their thin edges, and from the flock's violet light,
// which they catch more than the empty sky does; then a gentle darkening toward the corners
vec3 lightClouds(vec3 col, vec2 px, float dens, float md, float onDisc, float glowGain) {
  float near = max(md - 1.0, 0.0);
  float lit = exp(-near * 2.2) + exp(-near * 0.5) * 0.1 + 0.015;
  float edge = clamp(dens * (1.0 - dens) * 4.0, 0.0, 1.0);
  col *= 1.0 - mix(0.62, 0.55, onDisc) * dens;
  col += MOON_LIGHT * glowGain * (dens * 0.12 + edge * 0.45) * lit * 0.5 * (1.0 - 0.92 * onDisc);
  float ld = length(px - uLight.xy) / max(uLight.z, 1.0);
  float fl = uLight.w * exp(-ld * ld * 1.4);
  col += vec3(0.034, 0.010, 0.085) * fl * (0.6 + 1.6 * dens);
  vec2 cv = px / uCss - 0.5;
  return col * (1.0 - 0.28 * dot(cv, cv));
}

// Holds the light under the ceiling (uCeil where text sits, 1 well out in the margins): past 70% of it, it bends
// smoothly toward it instead of clipping
vec3 holdDown(vec3 col, float hot) {
  float ceil = mix(uCeil, 1.0, hot);
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float knee = ceil * 0.7;
  float Lc = L < knee ? L : knee + (ceil - knee) * (1.0 - exp(-(L - knee) / (ceil - knee)));
  return col * (Lc / max(L, 1e-6));
}
`;

// The moon's surface
const MOON = `
// One size of crater: a Voronoi grid with at most one crater per cell (some cells are empty). Most are old, shallow
// and worn soft; a few are young, deep, with sharp rims, a peak in the middle of the big ones and a splash of bright
// ground thrown out around them. Returns the height, and how much brighter the ground is here.
vec2 craters(vec2 p, float seed, float fill) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 acc = vec2(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 c = i + g + seed;
      if (hash1(c * 1.37) > fill) continue;
      float k = hash1(c * 2.11);
      float rad = mix(0.14, 0.46, k * k);
      float fresh = pow(hash1(c * 5.3), 2.5);
      float d = length(g + hash2(c) * 0.8 + 0.1 - f) / rad;
      if (d > 2.4) continue;
      float depth = mix(0.3, 1.0, fresh);
      float bowl = d < 1.0 ? max(d * d - 1.0, -0.8) * depth : 0.0;
      float rim = exp(-(d - 1.0) * (d - 1.0) * mix(6.0, 20.0, fresh)) * 0.45 * depth;
      float peak = exp(-d * d * 50.0) * step(0.32, rad) * 0.3 * depth;
      acc.x += (bowl + rim + peak) * rad;
      acc.y += fresh * fresh * (exp(-max(d - 1.0, 0.0) * 2.4) * 0.55 + rim * 0.8);
    }
  }
  return acc;
}

// The surface's height (x) and the craters' brightening (y) at s (a map of the facing half: longitude times
// cos(latitude), latitude). In the seas (sea near 1) lava has flooded all but the biggest craters.
vec2 moonGround(vec2 s, float sea) {
  float flood = 1.0 - 0.85 * sea;
  vec2 a = craters(s * 1.5, 3.0, 0.45);
  vec2 b = craters(s * 3.6, 11.0, 0.5) * (1.0 - 0.6 * sea);
  vec2 c = craters(s * 8.5, 23.0, 0.55) * flood;
  vec2 d = craters(s * 20.0, 41.0, 0.6) * flood;
  vec2 e = craters(s * 44.0, 59.0, 0.6) * flood;
  float h = a.x * 1.25 + b.x * 0.6 + c.x * 0.3 + d.x * 0.14 + e.x * 0.06 + (noise(s * 90.0) - 0.5) * 0.008 * flood;
  return vec2(h, a.y + b.y * 0.8 + c.y * 0.6 + d.y * 0.4 + e.y * 0.25);
}

// One sea: an old impact basin flooded with dark lava, roughly round, fading out at its shore
float basin(vec2 s, vec2 c, float r) {
  return smoothstep(r + 0.16, r - 0.14, length((s - c) * vec2(1.0, 1.12)));
}

// Where the seas are (0 to 1) and how dark each is: mostly on the upper half and the left, like the moon's own
// near side. Not a copy of it, just the same kind of layout.
vec2 moonSea(vec2 s0) {
  // Lava doesn't keep to circles: the basins are warped, their shores wander, and lobes run out between them
  vec2 w = vec2(fbm3(s0 * 1.7 + 3.0), fbm3(s0 * 1.7 + 8.0)) - 0.5;
  vec2 s = s0 + w * 0.42;
  // A chain of basins across the north, joined into one dark sweep, a big pale ocean down the west, and a few
  // smaller, paler seas to the south and east
  float a = basin(s, vec2(-0.36, 0.44), 0.33);
  float b = basin(s, vec2(0.08, 0.5), 0.16);
  float c = basin((s - vec2(0.34, 0.14)) * mat2(0.8, 0.6, -0.6, 0.8) + vec2(0.34, 0.14), vec2(0.34, 0.14), 0.22);
  float link = basin(s * vec2(0.6, 1.4), vec2(-0.08, 0.36 * 1.4), 0.12);
  float d = basin(s, vec2(0.86, 0.3), 0.1);
  float e = basin(s, vec2(0.58, -0.24), 0.14);
  float f = basin(s, vec2(-0.22, -0.36), 0.17);
  float ocean = smoothstep(0.3, 0.75, (-s.x - 0.3) * 0.9 + (0.55 - abs(s.y - 0.1)) * 0.5);
  float field = max(max(max(a, b), max(c, link)), max(max(d * 0.85, e * 0.8), max(f * 0.7, ocean * 0.8)));
  float sea = smoothstep(0.2, 0.8, field * 1.05 - 0.1 + (fbm(s0 * 2.6 + w * 1.5) - 0.5) * 0.9);
  float dark = max(max(a, b), max(c, link)) * 0.95 + 0.7 * max(max(d, e), max(f, ocean)) * (1.0 - max(max(a, b), c));
  return vec2(sea, clamp(dark, 0.0, 1.0));
}

// A young crater's rays: long thin streaks splashing out from c, each reaching its own distance, with the dark ring
// and bright floor such a crater has
float rays(vec2 s, vec2 c, float reach) {
  vec2 d = s - c;
  float r = length(d);
  float a = atan(d.y, d.x);
  float streak = pow(noise(vec2(a * 22.0, c.x * 31.0)), 5.0) + 0.7 * pow(noise(vec2(a * 57.0, c.y * 17.0)), 8.0);
  float len = reach * (0.25 + 1.2 * noise(vec2(a * 7.0, 3.0)));
  float fall = exp(-r / len) * smoothstep(0.03, 0.09, r);
  float ring = exp(-pow((r - 0.05) / 0.018, 2.0));
  float floor0 = exp(-r * r / 0.0012);
  return streak * fall * (0.6 + 0.4 * noise(s * 40.0)) - ring * 0.25 + floor0 * 0.8;
}

// The moon's color at m (its centre at 0, edge at 1; y down). Linear, about MOON_PEAK luminance at its brightest.
vec3 moonColor(vec2 m) {
  // Lit from the left and a little above: a waning gibbous, the shadow eating into the right side
  vec3 light = normalize(vec3(-0.88, 0.14, 0.46));
  float z = sqrt(max(0.0, 1.0 - dot(m, m)));
  vec3 n = vec3(m.x, -m.y, z);
  float lat = asin(clamp(n.y, -1.0, 1.0));
  vec2 s = vec2(atan(n.x, n.z) * cos(lat), lat) + vec2(0.31, 0.07);

  // The slope of the ground, from the height map's differences, tilting the sphere's own normal
  vec2 seas = moonSea(s - vec2(0.31, 0.07));
  float sea = seas.x;
  float e = 0.003;
  vec2 g0 = moonGround(s, sea);
  float hx = moonGround(s + vec2(e, 0.0), sea).x;
  float hy = moonGround(s + vec2(0.0, e), sea).x;
  vec2 grad = vec2(hx - g0.x, hy - g0.x) / e;
  vec3 nb = normalize(n - vec3(grad.x, grad.y, 0.0) * 0.06);

  // Brightness of the ground itself: mottled highlands, seas of lava of different ages (some parts darker), young
  // craters and their splashes bright, and the rays
  float alb = mix(0.78, 0.4, sea * mix(0.75, 1.0, seas.y));
  alb *= 1.0 - 0.2 * sea * smoothstep(0.3, 0.75, fbm(s * 3.4 + 5.0));
  alb *= 0.8 + 0.4 * fbm(s * 11.0 + 2.0);
  alb += (fbm(s * 38.0) - 0.5) * 0.08;
  alb += g0.y * 0.32 * (1.0 - 0.4 * sea);
  alb += 0.3 * rays(s, vec2(0.04, -0.64), 0.7) + 0.06 * rays(s, vec2(-0.3, 0.26), 0.25);
  alb = max(alb, 0.05);

  // Lit by how directly the sun hits the ground, with some of the flat look a real moon has (it stays bright toward
  // the edge), and a soft terminator where the shadow starts; rims just past it still catch the light
  float mu0 = max(dot(nb, light), 0.0);
  float ls = 2.0 * mu0 / (mu0 + max(z, 0.05));
  float shade = mix(mu0, ls * 0.62, 0.5) * smoothstep(-0.06, 0.16, dot(n, light) + (dot(nb, light) - dot(n, light)) * 0.6);
  // Ash and bone, not white: the seas a cold grey
  vec3 high = vec3(0.84, 0.81, 0.79);
  vec3 low = vec3(0.6, 0.6, 0.68);
  vec3 c = mix(high, low, sea) * alb * shade * 0.78;
  // Earthshine: the night side faintly lit, so the whole disc shows against the sky
  c += vec3(0.0022, 0.0022, 0.0038) * (alb + 0.2) * (1.0 - smoothstep(-0.05, 0.12, dot(n, light)));
  return c;
}

// The moon as seen at px, turned down to fit where it hangs: lavender-tinted when turned down (blue adds little to
// luminance, so it can look brighter for the same contrast), so it reads as moonlight through violet haze rather
// than grey stone
vec3 moonAt(vec2 px) {
  vec2 m = (px - uMoon.xy) / uMoon.z;
  m *= min(1.0, 0.999 / max(length(m), 1e-4));
  vec3 surf = moonColor(m);
  float gain = mix(uCeil / MOON_PEAK, 1.0, uMoonHot * uHot);
  return mix(surf * vec3(0.96, 0.86, 1.5), surf, uMoonHot * uHot) * gain;
}
`;

export const FS = `${COMMON}${MOON}
uniform float uMoonSurface; // 1: draw the moon's disc here; 0: leave it to MOON_FS's canvas over it

void main() {
  // This pixel, in CSS pixels from the top left, and how many CSS pixels one canvas pixel covers
  vec2 px = vec2(v.x, 1.0 - v.y) * uCss;
  float cssPx = uCss.x / uRes.x;
  float H = uCss.y;
  float big = max(uCss.x, uCss.y);
  float y01 = px.y / H;
  vec2 mc = uMoon.xy;
  float md = length(px - mc) / uMoon.z;
  float hot = hotAt(px, md);
  // The moon's light is turned down where text sits like the moon is, and brightens smoothly into the margin
  float colGain = uCeil / MOON_PEAK;
  float glowGain = mix(colGain, 1.0, hot);

  // ----- The sky -----
  vec3 col = mix(vec3(0.0016, 0.0011, 0.0040), vec3(0.0060, 0.0028, 0.0150), smoothstep(0.1, 0.75, y01));
  // Violet light rising from the bottom of the screen, a little higher in the middle
  float glowY = 1.02 - 0.06 * exp(-pow((px.x / uCss.x - 0.45) * 2.2, 2.0));
  col += vec3(0.024, 0.0075, 0.050) * exp(-pow(max(0.0, glowY - y01) * 2.6, 1.3));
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
  col += vec3(0.0075, 0.0058, 0.016) * band * (0.35 + dust) * (1.0 - 0.8 * lanes);

  // Stars: two scatters, a thicker one in the Milky Way. Most are faint; they fade low down, near the moon and
  // behind clouds, and each twinkles at its own pace.
  float dens = cloudAt(px);
  float starVis = smoothstep(0.85, 0.35, y01) * smoothstep(2.0, 6.0, md);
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
  col += stars * starVis * (1.0 - dens);

  // The moon's glow: a dim, hazy corona with a faint ring of dull rose-violet in it, and a wide soft haze. Turned
  // down in the column, it keeps more of its strength than the moon does, so the moon still glows there.
  float near = max(md - 1.0, 0.0);
  float halo = exp(-near * 5.0) * 0.035 + exp(-near * 0.9) * 0.008 + exp(-md * 0.2) * 0.005;
  halo += exp(-pow((md - 2.1) / 0.45, 2.0)) * 0.005;
  col += mix(MOON_LIGHT, vec3(0.7, 0.5, 0.72), exp(-pow((md - 2.1) / 0.6, 2.0))) * halo * mix(glowGain * 2.6, glowGain, hot) * (1.0 - dens * 0.4);

  // The moon itself, when no canvas of its own is drawn over it
  float onDisc = 0.0;
  if (uMoonSurface > 0.5 && md < 1.02) {
    onDisc = smoothstep(1.0, 1.0 - 1.5 * max(1.0, cssPx) / uMoon.z, md);
    col = mix(col, moonAt(px), onDisc);
  }

  // Clouds over it all; the faint ones near the moon carry a ring of light (the 22 degree halo)
  col = lightClouds(col, px, dens, md, onDisc, glowGain);
  col += vec3(0.010, 0.004, 0.022) * dens * smoothstep(0.3, 0.75, y01);
  float ring = exp(-pow((md - 5.5) / 0.3, 2.0));
  col += mix(vec3(0.7, 0.45, 0.5), vec3(0.45, 0.55, 1.0), smoothstep(5.2, 5.8, md)) * ring * dens * 0.004 * glowGain / colGain;

  vec3 c = toSrgb(holdDown(col, hot));
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13)) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;

// The moon's disc on its own small canvas at the screen's full sharpness (uBox: where that canvas is, CSS pixels:
// left, top, width, height), with the same clouds and light over it as the sky has. Transparent outside the disc,
// premultiplied, so the sky's halo shows around it.
export const MOON_FS = `${COMMON}${MOON}
uniform vec4 uBox;

void main() {
  vec2 px = uBox.xy + vec2(v.x, 1.0 - v.y) * uBox.zw;
  float md = length(px - uMoon.xy) / uMoon.z;
  if (md > 1.02) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float cssPx = uBox.z / uRes.x;
  float disc = smoothstep(1.0, 1.0 - 1.2 * cssPx / uMoon.z, md);
  float hot = hotAt(px, md);
  float glowGain = mix(uCeil / MOON_PEAK, 1.0, hot);
  vec3 col = lightClouds(moonAt(px), px, cloudAt(px), md, 1.0, glowGain);
  vec3 c = toSrgb(holdDown(col, hot));
  gl_FragColor = vec4(c * disc, disc);
}
`;
