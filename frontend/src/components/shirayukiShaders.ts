// The Shirayuki theme's picture (ShirayukiSky.tsx): a still winter night over a frozen lake, with ribbons of icy
// silk sweeping through it and snow hanging in the air. One pass on the graphics card, no textures.
//
// - The sky: deep navy at the top into a cold cerulean light low down, a dusting of fine stars, and a bank of mist
//   lying on the ice at the horizon.
// - The lake: frozen, dark glass seen in perspective, holding the sky's glow near the horizon, frosted in drifts
//   with tiny crystals catching the light.
// - The ribbons: long, thin bands of silk that twist as they go, so they narrow to a bright line where they turn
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
const vec3 SILK = vec3(0.80, 0.90, 1.0);  // a ribbon facing you
const vec3 EDGE = vec3(0.18, 0.48, 1.0);  // its edges and its glow
const vec3 ICE = vec3(0.86, 0.94, 1.0);   // snow and glints
const vec3 MIST = vec3(0.30, 0.62, 1.0);  // the mist on the lake

// One ribbon of silk, along a path (see ribbons()). x is how far along it this pixel is and dist how far off its
// middle (both in units of the screen's height), len its length, hw its widest half-width, tw how fast it twists and
// from where, aa a pixel, blur how much wider and softer (the lake's reflection). Returns its light (rgb) and how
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
  float glow = exp(-pow(dist / (0.022 + blur * 2.0), 2.0)) * ends;
  return vec4(col * cover + EDGE * glow * 0.035, 1.0 - cover * (0.15 + 0.2 * face));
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

// The night sky at p (no stars, so the lake can mirror it): deep navy overhead into a cold cerulean light low
// down, with soft banks of mist hanging in it, lit from below
vec3 sky(vec2 p, float hz, float aspect) {
  float h = clamp(p.y / hz, 0.0, 1.0);
  vec3 c = mix(vec3(0.0008, 0.0016, 0.0045), vec3(0.0018, 0.0062, 0.024), smoothstep(0.0, 0.8, h));
  c = mix(c, vec3(0.006, 0.028, 0.10), smoothstep(0.6, 1.0, h));
  // A broad cold light, low on the left, as if from the ice itself
  float gl = length((p - vec2(aspect * 0.3, hz * 0.78)) / vec2(1.25, 0.8));
  c += vec3(0.004, 0.022, 0.085) * exp(-gl * gl * 2.6);
  float cloud = fbm(vec2(p.x * 1.6, p.y * 3.2) + vec2(3.0, uDrift / 2400.0));
  c += vec3(0.003, 0.016, 0.06) * smoothstep(0.42, 0.85, cloud) * smoothstep(0.15, 0.9, h);
  return c;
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

  // Where the ice meets the sky
  float hz = 0.8;

  // ---------- The sky ----------
  float h = clamp(p.y / hz, 0.0, 1.0);
  vec3 col = sky(p, hz, aspect);
  // Stars: fine and faint, thinning toward the horizon, sliding a touch as the page scrolls
  vec2 sp = (px + vec2(0.0, -uDrift / 2400.0 * 35.0)) / 7.0;
  vec2 sid = floor(sp);
  if (hash1(sid) < 0.05) {
    vec2 sc = 0.25 + 0.5 * hash2(sid);
    float sd = length(fract(sp) - sc) * 7.0;
    col += ICE * (1.0 - smoothstep(0.2, 1.1 + cssPx * 0.5, sd)) * pow(hash1(sid + 4.0), 4.0) * 0.35 * (1.0 - h * 0.9);
  }
  col = ribbons(p, col, aspect, aa, 0.0);

  // ---------- The frozen lake: dark glassy ice holding a soft reflection, frosted in drifts ----------
  if (p.y > hz) {
    float dz = p.y - hz;
    float z = 0.06 / (dz + 0.004);
    vec2 fl = vec2((p.x - aspect * 0.5) * z * 1.4, z * 1.2 + uDrift / 2400.0 * 10.0);
    // The reflection: the sky mirrored, fading as the ice comes toward you, so the horizon glows and the near ice
    // is dark glass
    vec3 refl = sky(vec2(p.x, 2.0 * hz - p.y), hz, aspect);
    // Frost lying on the ice in drifts, in perspective, and faint long streaks where the wind swept it
    float frost = smoothstep(0.5, 0.85, fbm(fl * 0.3 + vec2(4.0, 1.0)));
    float streak = smoothstep(0.55, 0.9, fbm(vec2(fl.x * 0.12, fl.y * 1.6) + 9.0));
    vec3 ice = vec3(0.0012, 0.0045, 0.017) + vec3(0.03, 0.075, 0.17) * (frost * 0.3 + streak * 0.08);
    float fres = exp(-dz * 26.0) * 0.9;
    col = mix(ice, refl, fres * (1.0 - frost * 0.6));
    // The line where the ice meets the sky, lit by the mist
    col += MIST * exp(-pow(dz / 0.0035, 2.0)) * 0.05;
    // Frost crystals catching the light: tiny points, more of them in the frosted drifts
    vec2 ip = px / 6.0;
    vec2 iid = floor(ip);
    if (hash1(iid + 33.0) < 0.03 + 0.12 * frost) {
      float sd = length(fract(ip) - 0.3 - 0.4 * hash2(iid + 2.0)) * 6.0;
      col += ICE * (1.0 - smoothstep(0.2, 1.0 + cssPx * 0.5, sd)) * hash1(iid + 8.0) * 0.5 * smoothstep(0.0, 0.03, dz);
    }
  }

  // ---------- The mist on the ice, brightest at the horizon ----------
  float mh = (p.y - hz) / 0.05;
  float wisp = fbm(vec2(p.x * 3.0, p.y * 9.0) + vec2(uDrift / 2400.0 * 2.0, 0.0));
  float mist = exp(-mh * mh) * (0.55 + 0.6 * wisp) + exp(-pow((p.y - hz - 0.02) / 0.13, 2.0)) * 0.22 * wisp;
  col += MIST * mist * 0.11;

  // ---------- The snow, far to near ----------
  vec3 flakes = vec3(0.0);
  flakes += snow(px, 20.0, 28.0, 12.0, 0.55, 0.0, 0.35, 0.0, 0.0) * 0.35;
  flakes += snow(px, 34.0, 30.0, 20.0, 0.8, 0.2, 0.32, 13.0, 0.012) * 0.55;
  flakes += snow(px, 56.0, 30.0, 25.0, 1.2, 0.5, 0.3, 29.0, 0.02) * 0.75;
  flakes += snow(px, 96.0, 24.0, 20.0, 2.0, 1.6, 0.22, 47.0, 0.0) * 0.5;
  flakes += snow(px, 170.0, 20.0, 15.0, 4.2, 3.6, 0.2, 71.0, 0.0) * 0.28;
  col += flakes;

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
  // barely touched, and brighter things stay brighter than dimmer ones, so a ribbon keeps its lit edges and its
  // sheen. Beside the page only the very brightest is rolled off, past 70%.
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float Lk = L < 0.7 ? L : 0.7 + 0.3 * (1.0 - exp(-(L - 0.7) / 0.3));
  float Lc = mix(L / (1.0 + L / uCeil), Lk, hot);
  col *= Lc / max(L, 1e-6);
  // What was dimmed most turns sapphire at the same brightness: blue adds little to luminance, so the ribbons and
  // snow can still glow there without costing the text any contrast
  vec3 sapphire = vec3(0.07, 0.26, 1.0);
  float squeezed = clamp((L - Lc) / max(L, 1e-6), 0.0, 1.0);
  col = mix(col, sapphire * (Lc / dot(sapphire, vec3(0.2126, 0.7152, 0.0722))), smoothstep(0.3, 0.9, squeezed) * 0.75);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13) * 100.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
