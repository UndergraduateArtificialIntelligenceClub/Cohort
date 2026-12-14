// The Aurora theme's sky (AuroraSky.tsx), as WebGL shaders. They're plain strings in their own file so
// frontend/scripts/make-aurora-card.py can read them too and draw the shop card from the same picture.
//
// A winter night by a frozen lake: a teal sky full of stars, tall curtains of northern lights in green with magenta
// and red at their tops, an orange glow low on the horizon at the left, a snow-covered mountain rising to the right,
// and the ice below mirroring all of it. One pass, no textures.
//
// - The curtains are four bands, each a wandering line across the sky with a sharp bright lower edge and a long fade
//   upward. They're streaked with fine rays (noise stretched tall and thin, slanting a little) and bunch into bright
//   folds in places and thin to nothing in others. uT moves them; AuroraSky.tsx only moves it while the page is
//   scrolling or settling, so a page left alone is a still picture. uR holds up to four ripples (a tick): a wave of
//   light running along the curtains both ways from where it started. uF brightens the whole sky for a moment (a big
//   tick).
// - The mountain is a ridge line with a rough edge, its snow lit faintly green by the lights, darker where rock and
//   forest show through toward its foot. A strip of snowy shore runs along the water.
// - The lake is the scene above, mirrored, its rays softened and shivering a little, darker the nearer it gets,
//   with patches of frosted ice.
// - Where text sits (the page's column, uCol), everything is held under uCeil relative luminance, so the theme's
//   text keeps 4.5:1 (public/skins/aurora.css). Beside the page, on a wide screen, it shows at full strength. The two
//   meet over a wide soft ramp. uHot 0 holds it everywhere.
// Colors are worked out in linear light and turned into sRGB at the end, with a little dither so the dark gradients
// don't band.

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

// How much brighter the curtains are at fx (0 to 1 across the window), from the ripples running along them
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

// The northern lights at x (across, in screen heights) and h (height above the horizon, in screen heights). soft
// 0 is the sky itself; 1 blurs the rays, for their reflection in the ice.
vec3 aurora(float x, float h, float fx, float soft) {
  vec3 c = vec3(0.0);
  float boost = 1.0 + ripple(fx) * 1.4 + uF * 1.1;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float xs = x * (0.75 + fi * 0.2) + fi * 7.3;
    // The ribbon's middle swings up and down across the sky in big S-curves, and folds a little as it waves
    float mid = 0.1 + fi * 0.09 + 0.46 * (fbm1(xs * 1.3 + uT * 0.04 + fi * 3.1) - 0.5) + 0.025 * sin(xs * 5.1 + uT * 0.3 + fi);
    float d = h - mid;
    // A glowing band, sharper underneath than on top, with faint streaks rising from it
    float band = exp(-pow(d / (d < 0.0 ? 0.018 : 0.05), 2.0));
    float tall = 0.13 + 0.05 * fi;
    float rise = d < 0.0 ? 0.0 : exp(-d / tall) * (1.0 - band);
    float rx = xs * 70.0 + d * (6.0 + 6.0 * fi) + 4.0 * fbm1(xs * 2.0 + uT * 0.12 + fi);
    float ray = noise(vec2(rx, d * 3.0 + fi * 9.0 - uT * 0.25)) * 0.65 + noise(vec2(rx * 2.3, d * 5.0 + fi)) * 0.35;
    ray = mix(0.4 + 1.0 * ray * ray, 0.6, soft);
    // Bright stretches and gaps along the ribbon, so the sky between them shows through dark
    float fold = smoothstep(0.32, 0.72, fbm1(xs * 0.9 + fi * 5.0 + uT * 0.03));
    // Brightest low at the left, over the glow, as in a long exposure looking toward town
    float near = 0.75 + 0.6 * exp(-pow((fx - 0.25) / 0.25, 2.0)) * exp(-h / 0.3);
    float k = (band * (0.7 + 0.3 * ray) * 0.75 + rise * ray * 0.4) * fold * near * (1.0 - fi * 0.14);
    // Green in the band, a cooler green in the streaks, magenta where they reach highest
    vec3 col = mix(vec3(0.10, 0.62, 0.20), vec3(0.06, 0.42, 0.26), smoothstep(0.0, tall, d));
    col = mix(col, vec3(0.34, 0.07, 0.24), smoothstep(tall * 0.8, tall * 2.4, d));
    c += col * k;
  }
  // A faint green veil over the upper sky, and a rosy haze low at the left
  c += vec3(0.006, 0.035, 0.02) * smoothstep(0.05, 0.5, h) * fbm(vec2(x * 1.5, h * 2.0) + uT * 0.02);
  c += vec3(0.05, 0.015, 0.025) * exp(-pow((fx - 0.08) / 0.2, 2.0)) * exp(-pow((h - 0.15) / 0.15, 2.0));
  return c * boost;
}

// The ridge line's height above the horizon at fx (0 to 1 across the window), in screen heights: low hills at the
// left, then a mountain rising steeply and running on up to the right, with a rough edge
float ridge(float fx, float x) {
  float hills = 0.016 + 0.012 * fbm1(x * 9.0);
  float m = 0.19 * smoothstep(0.21, 0.36, fx) + 0.28 * smoothstep(0.32, 1.15, fx) + 0.02 * sin(fx * 9.0);
  return max(hills, m + 0.012 * (fbm1(x * 14.0) - 0.5) + 0.004 * (n1(x * 60.0) - 0.5));
}

// The sky, the lights and the mountain at (x, h), h at or above the horizon
vec3 scene(float x, float h, float fx, float soft, vec2 px) {
  // The sky: teal-black overhead, a lighter teal lower down, and the orange glow low at the left
  vec3 sky = mix(vec3(0.0045, 0.020, 0.018), vec3(0.0035, 0.012, 0.012), smoothstep(0.0, 0.55, h));
  float gd = length(vec2((fx - 0.215) * uCss.x / uCss.y, h * 1.25));
  sky += vec3(0.95, 0.5, 0.2) * exp(-gd / 0.06) * 1.1 + vec3(0.42, 0.16, 0.07) * exp(-gd / 0.15) * 0.45;
  // Stars, a few bright and many faint, dimmer low down and behind the lights
  vec2 cell = floor(px / 9.0);
  vec2 off = vec2(hash(cell + 7.0), hash(cell + 3.0)) - 0.5;
  float sd = length(fract(px / 9.0) - 0.5 - off * 0.6);
  float star = step(0.93, hash(cell)) * smoothstep(0.12, 0.0, sd) * (0.15 + 0.85 * pow(hash(cell + 1.0), 3.0));
  vec3 a = aurora(x, h, fx, soft);
  vec3 c = sky + a + vec3(0.55, 0.6, 0.65) * star * smoothstep(0.02, 0.2, h) * (1.0 - soft) * 0.6;

  // The mountain in front: snow lit faintly by the sky and the lights, rock and forest showing through lower down
  float top = ridge(fx, x);
  if (h < top) {
    float down = (top - h) / max(top, 0.02);
    // Even snow, brightest along the ridge, with dark rock breaking through, drawn out a little down the slope, and
    // fine grain
    float rocks = fbm(vec2(x * 38.0 + h * 22.0, h * 60.0) + 2.0);
    float rock = smoothstep(0.55, 0.66, rocks) * smoothstep(0.04, 0.25, down);
    float patchy = 0.75 + 0.5 * fbm(vec2(x * 5.0, h * 9.0));
    float grit = noise(px / 2.0);
    vec3 snow = vec3(0.06, 0.07, 0.085) * pow(1.0 - down, 1.1) * patchy * (0.9 + 0.2 * grit) * (1.35 - 0.55 * fx);
    snow *= 1.0 - 0.6 * rock;
    snow += vec3(0.004, 0.022, 0.01) * (1.0 + uF) * (1.0 - down);
    snow += vec3(0.07, 0.03, 0.012) * exp(-pow((fx - 0.25) / 0.08, 2.0)) * (1.0 - down);
    // The dark forest along its foot, with a ragged top edge
    float forest = smoothstep(0.42, 0.6, down + 0.4 * (fbm(vec2(x * 26.0, h * 50.0)) - 0.5));
    c = mix(snow, vec3(0.0015, 0.004, 0.004), forest * 0.94);
  }
  return c;
}

void main() {
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float H = uCss.y;
  // The horizon, a little below the middle (lower on a tall phone, so there's more sky)
  float yh = H * mix(0.64, 0.7, smoothstep(1.0, 2.0, uCss.y / uCss.x));
  float x = px.x / H;
  float fx = px.x / uCss.x;
  float h = (yh - px.y) / H;

  vec3 c;
  if (h >= 0.0) {
    c = scene(x, h, fx, 0.0, px);
    // The snowy shore along the water, with dark tufts of brush
    float shore = smoothstep(0.012, 0.004, h);
    vec3 bank = vec3(0.03, 0.04, 0.044) * (0.4 + 1.6 * smoothstep(0.45, 1.0, fx));
    bank = mix(bank, vec3(0.003, 0.005, 0.006), step(0.7, n1(px.x / 4.0)) * smoothstep(0.004, 0.011, h));
    c = mix(c, bank, shore);
  } else {
    // The ice: the scene above, mirrored, shivering a little and softened, darker toward you, with frosted patches
    float dd = -h;
    float shiver = 0.0015 * sin(dd * 260.0 + x * 9.0 + uT * 0.8) * smoothstep(0.0, 0.05, dd);
    // Reflections on ice smear downward, so what's just above the horizon stretches a long way toward you
    vec3 m = scene(x + shiver, dd * 0.5 + 0.004, fx, 1.0, vec2(px.x, yh - dd * H * 0.5));
    c = m * mix(0.75, 0.08, smoothstep(0.0, 0.3, dd));
    c += vec3(0.004, 0.017, 0.015) * (0.5 + 1.0 * smoothstep(0.0, 0.35, dd));
    // Frosted patches and long streaks in the ice, catching a little of the light
    float frost = smoothstep(0.5, 0.75, fbm(vec2(x * 3.0, dd * 14.0) + 11.0));
    float streak = fbm(vec2(x * 1.2, dd * 70.0) + 3.0);
    c *= 0.75 + 0.5 * streak;
    c = mix(c, vec3(0.016, 0.03, 0.03) + m * 0.1, frost * 0.55);
  }

  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edge = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, edge) * uHot;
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
