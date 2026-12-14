// The Aurora theme's sky (AuroraSky.tsx), as WebGL shaders. They're plain strings in their own file so
// frontend/scripts/make-aurora-card.py can read them too and draw the shop card from the same picture.
//
// A winter night by a frozen lake, after a photo: curtains of northern lights in green with magenta at their tops, a
// teal sky full of stars, an orange glow low on the horizon at the left, a snowy mountain rising to the right, and
// the ice below mirroring it all. One pass, no textures.
//
// The lights are drawn the way they really hang: as tall curtains in the sky, some near and some far. Each pixel
// looks out along its line of sight and samples the layer of sky the lights glow in at 30 heights; at each height
// the curtains are wavy lines across the ground plan. Stacked up, those lines become sheets that rise from a sharp
// lower edge and fade upward, near ones tall and wide, far ones squeezed down toward the horizon, and the variation
// along each curtain turns into vertical rays. A sample also widens the curtain by however far its step travels, so
// a thin curtain never slips between two samples and flickers.
//
// uT moves the curtains (they wave and their rays drift); AuroraSky.tsx only runs it while the page is scrolling or
// settling, so a page left alone is a still picture. uR holds up to four ripples (a tick): a wave of light running
// across the sky both ways from where it started. uF brightens everything for a moment (a big tick).
//
// Where text sits (the page's column, uCol), everything is held under uCeil relative luminance, so the theme's text
// keeps 4.5:1 (public/skins/aurora.css). Beside the page, on a wide screen, it shows at full strength. The two meet
// over a wide soft ramp. uHot 0 holds it everywhere.
// Colors are worked out in linear light, tone-mapped like a long exposure and turned into sRGB at the end, with a
// little dither so the dark gradients don't band.

export const VS = "attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}";

export const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;   // the canvas, in its own pixels
uniform vec2 uCss;   // the same, in CSS pixels
uniform float uT;    // the sky's clock, which only runs while you scroll or tick
uniform float uF;    // a big tick's flare, 0 to 1
uniform vec2 uCol;   // the text column's left and right edge, CSS pixels
uniform float uCeil; // brightest relative luminance allowed in the column
uniform float uHot;  // 1 normally; 0 holds it everywhere
uniform vec4 uR[4];  // ripples: x (0 to 1 across the window), age in seconds, strength
varying vec2 v;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

float n1(float x) {
  return noise(vec2(x, 0.5));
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

float fbm1(float x) {
  return 0.55 * n1(x) + 0.3 * n1(x * 2.1 + 3.7) + 0.15 * n1(x * 4.3 + 8.1);
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// How much brighter the lights are at fx (0 to 1 across the window), from the ripples running across them
float ripple(float fx) {
  float b = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 r = uR[i];
    if (r.z <= 0.0) continue;
    float f = r.y * 0.55;
    float d = min(abs(fx - (r.x + f)), abs(fx - (r.x - f)));
    b += r.z * exp(-d * d * 90.0) * exp(-r.y * 1.1);
    b += r.z * 0.5 * exp(-abs(fx - r.x) * 6.0) * exp(-r.y * 3.0);
  }
  return b;
}

float h1(float x) {
  return fract(sin(x * 127.1) * 43758.5453);
}

// Smooth 1D noise, cheaper than the 2D kind
float v1(float x) {
  float i = floor(x);
  float f = fract(x);
  return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f));
}

// The northern lights along a line of sight rd (y up, z ahead). steps: how many heights to sample (fewer for the
// reflection, which is blurred anyway). seed jitters where the samples fall, so their spacing never shows as bands.
vec3 lights(vec3 rd, float steps, float seed) {
  if (rd.y <= 0.002) return vec3(0.0);
  vec3 c = vec3(0.0);
  float A0 = 1.5;
  float A1 = 6.5;
  for (int i = 0; i < 30; i++) {
    float fi = float(i);
    if (fi >= steps) break;
    // Heights packed closer near the bottom, where the light is brightest
    float u = (fi + seed) / steps;
    float a = A0 + (A1 - A0) * u * u;
    float da = (A1 - A0) * (2.0 * u + 1.0 / steps) / steps;
    float t = a / rd.y;
    vec2 q = rd.xz * t;
    // Rays lean a little as they rise; the offset keeps the window's middle from lining up with a gap
    q.x += a * 0.18 + 6.3 + q.y * 0.15;
    // The curtains: the lines of a warped field across the ground plan, so they snake and fold
    float wv = q.y * 0.6 + 3.2 * (0.5 * v1(q.x * 0.22 + q.y * 0.05 + uT * 0.035) + 0.32 * v1(q.x * 0.55 - uT * 0.05 + 4.0) + 0.18 * v1(q.x * 1.3 + 9.0));
    float k = floor(wv);
    float d = abs(fract(wv) - 0.5);
    // How far this step travels across the curtains, so the curtain is widened to match
    float dv = 0.6 * da / max(rd.y, 0.01) * abs(rd.z) * 0.6;
    // Soft, as in a long exposure, and far ones softer still through the air, which also keeps them from speckling
    float w = sqrt(0.004 + dv * dv + t * t * 0.00004);
    float line = exp(-d * d / (w * w)) * (0.05 / w);
    float haze = exp(-d / 0.15) * 0.035;
    // Each curtain is bright in stretches and gone in others, and its lower edge rises and falls
    float lit = smoothstep(0.38, 0.78, v1(q.x * 0.07 + k * 7.31 + uT * 0.02) * 0.75 + h1(k + 3.0) * 0.4);
    float edge = A0 + 0.5 * v1(q.x * 0.35 + k * 3.1);
    float f = (a - edge) / (A1 - edge);
    // A bright hem along the bottom, then a long fade up through the rays
    float prof = smoothstep(-0.012, 0.015, f) * (exp(-max(f, 0.0) / 0.035) * 1.2 + exp(-max(f, 0.0) * 4.5) * 0.55 + exp(-max(f, 0.0) * 1.3) * 0.3);
    // Rays: variation along the curtain that barely changes with height, so it streaks upward
    float ray = v1(q.x * 3.1 + k * 13.0 + a * 0.15 - uT * 0.08) * 0.6 + v1(q.x * 9.3 + k * 5.0 + uT * 0.05) * 0.4;
    ray = 0.45 + 0.8 * ray * ray;
    // Green low down, into magenta and red where the curtains reach highest, and a pink fringe right at the bottom
    vec3 col = mix(vec3(0.16, 1.0, 0.40), vec3(0.08, 0.7, 0.42), smoothstep(0.05, 0.4, f));
    col = mix(col, vec3(0.6, 0.12, 0.4), smoothstep(0.5, 1.0, f));
    col += vec3(0.6, 0.1, 0.4) * exp(-pow((f + 0.005) / 0.008, 2.0)) * 0.25;
    // Far curtains dim into the air near the horizon, and none hang right overhead (one that close would fill the
    // top of the window as a flat haze)
    float far = exp(-t * 0.022) * smoothstep(3.0, 6.0, q.y);
    // Weighted by how far the line of sight travels through this slice of sky, which is longer looking low (softened,
    // as a camera's exposure would, so the curtains overhead still show)
    c += col * (line * ray + haze) * prof * lit * far * da / pow(max(rd.y, 0.04), 0.55);
  }
  return c * 2.4;
}

// The ridge line's height above the horizon at fx (0 to 1 across the window), in screen heights: low hills at the
// left, then a long shoulder rising to a flat top, a saddle, and a steady climb to the right, with a rough edge
float ridge(float fx, float x) {
  float hills = 0.014 + 0.01 * fbm1(x * 9.0);
  float m = 0.2 * pow(smoothstep(0.22, 0.48, fx), 0.6) - 0.016 * exp(-pow((fx - 0.53) / 0.045, 2.0))
          + 0.27 * smoothstep(0.5, 1.08, fx);
  return max(hills, m + 0.006 * (fbm1(x * 22.0) - 0.5) + 0.003 * (n1(x * 90.0) - 0.5) + 0.0015 * (n1(x * 300.0) - 0.5));
}

// The sky behind the lights at height h (screen heights above the horizon): teal-black overhead, lighter low down,
// and the orange glow low at the left
vec3 sky(float h, float fx, float aspect) {
  vec3 c = mix(vec3(0.006, 0.026, 0.024), vec3(0.002, 0.008, 0.009), smoothstep(0.0, 0.6, h));
  float gd = length(vec2((fx - 0.215) * aspect, h * 1.25));
  c += vec3(0.95, 0.5, 0.2) * exp(-gd / 0.06) * 1.5 + vec3(0.5, 0.2, 0.08) * exp(-gd / 0.15) * 0.6;
  c += vec3(0.06, 0.015, 0.03) * exp(-pow((fx - 0.1) / 0.25, 2.0)) * exp(-h / 0.25);
  // Airglow: the sky is always a little brighter, and greener, toward the horizon
  c += vec3(0.003, 0.016, 0.011) * exp(-h / 0.18);
  return c;
}

// The relief of the mountain's face: gullies running down the fall line (down and to the left, across a slope that
// climbs to the right), sharp-crested like eroded snow, with finer bumps over them
float relief(float x, float h) {
  vec2 p = vec2(x - 0.45 * h, h + 0.45 * x);
  float g = 1.0 - abs(2.0 * fbm(vec2(p.x * 13.0, p.y * 2.2) + 3.0) - 1.0);
  return g * 0.6 + fbm(vec2(p.x * 45.0, p.y * 12.0) + 9.0) * 0.4;
}

// The snowy mountain at (x, h), already known to be below the ridge (top)
vec3 mountain(float x, float h, float fx, float top, vec2 px, vec3 glow) {
  float down = (top - h) / max(top, 0.02);
  // Light from the upper left falls across the relief, so one side of every gully is lit and the other in shade
  float e = 0.0015;
  float r0 = relief(x, h);
  vec3 n = normalize(vec3((r0 - relief(x + e, h)) / e * 0.018, (r0 - relief(x, h + e)) / e * 0.018, 1.0));
  float sun = max(dot(n, normalize(vec3(-0.55, 0.6, 0.55))), 0.0);
  // Snow, grey-blue, brightest high up, peppered with rock that shows more lower down
  vec3 snow = vec3(0.016, 0.019, 0.024) * (0.15 + 1.3 * sun) * (1.15 - 0.6 * down) * (1.2 - 0.35 * fx);
  // Soft mottling and patches of rock, more of them lower down, and a fine grain
  float mottle = fbm(vec2(x * 18.0, h * 26.0) + 7.0);
  // Rock and shrub, in narrow streaks running down the fall line, and fine flecks of them
  vec2 fall = vec2(x - 0.45 * h, h + 0.45 * x);
  float rock = smoothstep(0.56 - 0.1 * down, 0.7, fbm(vec2(fall.x * 110.0, fall.y * 14.0) + 5.0));
  float fleck = smoothstep(0.6, 0.78, fbm(vec2(fall.x * 400.0, fall.y * 90.0) + 13.0)) * (0.4 + 0.6 * down);
  snow *= (0.75 + 0.5 * mottle) * (1.0 - 0.75 * rock) * (1.0 - 0.6 * fleck) * (0.93 + 0.14 * noise(px / 1.5));
  snow += glow * 0.3 * (0.3 + 0.7 * sun) * (1.0 - down);
  // The orange glow catches the shoulder nearest it
  snow += vec3(0.09, 0.04, 0.015) * exp(-pow((fx - 0.26) / 0.09, 2.0)) * (0.4 + sun) * (1.0 - 0.6 * down);
  // Birch forest along the foot: its edge climbs up the gullies and is ragged with single trees, and between the dark
  // trunks a little snow shows through
  float line = 0.42 + 0.18 * (fbm1(x * 7.0) - 0.5) - 0.25 * (r0 - 0.5) + 0.12 * (fbm(vec2(x * 30.0, h * 25.0)) - 0.5);
  float forest = smoothstep(line, line + 0.16, down);
  // Snowy clearings among the trees
  forest *= 1.0 - 0.6 * smoothstep(0.6, 0.8, fbm(vec2(x * 22.0, h * 35.0) + 31.0));
  vec3 woods = vec3(0.0025, 0.0035, 0.0045) * (0.7 + 0.6 * fbm(vec2(x * 40.0, h * 30.0)));
  woods += vec3(0.008, 0.009, 0.011) * smoothstep(0.75, 0.95, noise(px / vec2(1.3, 3.0))) * (1.0 - forest * 0.5);
  // Thinning trees above the edge darken the snow
  float stray = smoothstep(line - 0.2, line, down) * smoothstep(0.45, 0.7, fbm(vec2(x * 120.0, h * 60.0)));
  return mix(mix(snow, woods, stray * 0.7), woods, forest);
}

void main() {
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float H = uCss.y;
  float aspect = uCss.x / uCss.y;
  // The horizon, a little below the middle (lower on a tall phone, so there's more sky)
  float yh = H * mix(0.64, 0.7, smoothstep(1.0, 2.0, 1.0 / aspect));
  float x = px.x / H;
  float fx = px.x / uCss.x;
  float h = (yh - px.y) / H;
  // The line of sight: looking level at the horizon, the window about 90 degrees wide on a laptop
  vec3 rd = normalize(vec3((px.x - uCss.x * 0.5) / H, h, 0.75));
  // Where the samples fall, shifted at random per pixel, so their spacing never shows as bands
  float seed = hash(floor(px) * 0.71 + 3.0);
  // Brightest low at the left, over the glow, as in the photo
  float boost = (1.0 + ripple(fx) * 1.4 + uF * 1.1) * (0.8 + 0.9 * exp(-pow((fx - 0.22) / 0.3, 2.0)));
  // The light the curtains throw on the snow: a faint green, stronger in a flare
  vec3 glow = vec3(0.004, 0.03, 0.014) * (1.0 + uF * 1.5);

  vec3 c;
  if (h >= 0.0) {
    float top = ridge(fx, x);
    if (h < top) {
      c = mountain(x, h, fx, top, px, glow);
    } else {
      c = sky(h, fx, aspect);
      vec3 a = lights(rd, 30.0, seed) * boost;
      // Stars, a few bright and many faint, dimmer low down and fading behind the lights
      vec2 cell = floor(px / 9.0);
      vec2 off = vec2(hash(cell + 7.0), hash(cell + 3.0)) - 0.5;
      float sd = length(fract(px / 9.0) - 0.5 - off * 0.6);
      float star = step(0.93, hash(cell)) * smoothstep(0.12, 0.0, sd) * (0.15 + 0.85 * pow(hash(cell + 1.0), 3.0));
      star *= smoothstep(0.02, 0.2, h) / (1.0 + dot(a, vec3(4.0)));
      c += a + vec3(0.5, 0.55, 0.6) * star * 0.6;
    }
    // The snowy shore along the water, with dark tufts of brush
    // The snowy bank along the water, wider and brighter toward the right, with dark tufts of shrub along its top
    float bankTop = mix(0.006, 0.026, smoothstep(0.35, 1.0, fx)) + 0.004 * (fbm1(x * 30.0) - 0.5);
    float shore = smoothstep(bankTop, bankTop - 0.003, h);
    vec3 bank = vec3(0.03, 0.034, 0.04) * (0.5 + 0.9 * smoothstep(0.35, 1.0, fx)) * (0.8 + 0.4 * fbm(px / 6.0)) + glow * 0.25;
    float shrub = smoothstep(0.62, 0.8, fbm(vec2(px.x / 3.0, px.y / 1.5) + 2.0)) * smoothstep(bankTop - 0.012, bankTop, h);
    bank = mix(bank, vec3(0.002, 0.003, 0.004), shrub * 0.9);
    c = mix(c, bank, shore);
  } else {
    // The ice: the scene above, mirrored. Its surface isn't perfectly flat, so the reflection is smeared into
    // vertical streaks, more the nearer you look, and it's darker toward you, with frosted patches of snow.
    float dd = -h;
    float rough = (noise(vec2(px.x / 10.0, dd * 40.0)) - 0.5) * 0.5 + (noise(vec2(px.x / 34.0, dd * 12.0)) - 0.5);
    float mh = dd + rough * 0.045 * smoothstep(0.0, 0.15, dd) + 0.002;
    float top = ridge(fx, x);
    vec3 m;
    if (mh < top) {
      m = mountain(x, mh, fx, top, px, glow) * 0.45;
    } else {
      vec3 rr = normalize(vec3((px.x - uCss.x * 0.5) / H, mh, 0.75));
      m = sky(mh, fx, aspect) + lights(rr, 12.0, seed) * boost;
    }
    c = m * mix(0.65, 0.1, smoothstep(0.0, 0.25, dd));
    c += vec3(0.003, 0.014, 0.013) * (0.5 + 1.0 * smoothstep(0.0, 0.35, dd));
    float frost = smoothstep(0.55, 0.75, fbm(vec2(x * 1.6, dd * 45.0) + 11.0)) * smoothstep(0.0, 0.08, dd);
    c = mix(c, vec3(0.016, 0.03, 0.03) + m * 0.1 + glow * 0.6, frost * 0.45);
  }

  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edge = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, edge) * uHot;
  // Tone-mapped like a long exposure, so the bright cores roll off softly instead of clipping
  c = 1.0 - exp(-c * 1.6);
  // In the column the sky is exposed darker (keeping its shapes), then held under the ceiling; past 70% of it, the
  // light bends smoothly toward it, so the lights still swell instead of clipping
  c *= mix(0.55, 1.0, hot);
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float cap = mix(uCeil, 1.0, hot);
  float knee = cap * 0.7;
  float Lc = L < knee ? L : knee + (cap - knee) * (1.0 - exp(-(L - knee) / (cap - knee)));
  c *= Lc / max(L, 1e-6);

  vec3 s = toSrgb(c);
  s += (hash(gl_FragCoord.xy + fract(uT * 7.13) * 100.0) - 0.5) / 255.0;
  gl_FragColor = vec4(s, 1.0);
}
`;
