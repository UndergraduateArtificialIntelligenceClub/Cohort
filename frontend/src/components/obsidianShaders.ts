// The Obsidian theme's picture (ObsidianSky.tsx): polished volcanic glass, knapped like a blade, under studio
// lights. One pass on the graphics card, no textures.
//
// - The surface is flake scars, the way obsidian breaks when it's knapped: shallow oval dishes, each at its own angle
//   and size, mostly struck from the same side. Wherever two meet, the deeper one wins (flaking cuts glass away), so
//   they meet in sharp curved ridges. (A first version broke it into flat Voronoi shards; it looked like tiles.)
// - Faint conchoidal ripples spread from the point each flake was struck from, at the scar's end, wider apart as
//   they go. They're kept faint: they shimmer in the reflections rather than draw rings.
// - The light: a broad softbox and a thin strip light, like a product shot of something black and glossy. Black
//   glass shows almost nothing but what it reflects, so the softboxes are the whole picture, bent by every dish. Where
//   the reflection lands depends on the surface's tilt (doubled, as a mirror does) and a little on the pixel's place,
//   so the light falls across one diagonal stretch of the slab rather than on every scar at once. uTilt slides the
//   rig, so when ObsidianSky.tsx moves it (scrolling, a mouse, a tick) the light sweeps across the scars.
// - The ridges are crisp silver hairlines where the softboxes fall, and nearly black elsewhere: the theme's
//   signature, like the white fractures on the black weapon wrap it's from.
// - A glint wave (uS) is a ring that runs out from a point and lights up the ridges and faces it passes, each scar
//   at its own moment. A tick sends one out from the checkmark.
// - Where text sits (the page's column, uCol), the glass is exposed darker and then held under uCeil relative
//   luminance, so the theme's text keeps 4.5:1 (obsidian.css). Beside the page, on a wide screen, it shows at full
//   brightness. The two meet over a wide soft ramp, so there's no visible line.
// Colors are worked out in linear light and turned into sRGB at the end, with a little dither so the dark gradients
// don't band. Monochrome, a hair cool. No pure black or white: the darkest is a graphite black, the brightest a
// silver white.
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
uniform vec2 uTilt;  // where the light rig has slid to, about -1 to 1 each way (0, 0 is at rest)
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

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// The studio: what a direction reflects. e is where the reflected ray lands on the light rig (screen-sized units).
// A broad softbox and a thin strip light beside it, both on a diagonal, and a faint wash so the glass is never dead.
float rig(vec2 e) {
  vec2 dir = normalize(vec2(0.78, 0.62));
  float a = dot(e, dir);
  float b = dot(e, vec2(-dir.y, dir.x));
  // The softboxes are long but not endless: they fade out toward their ends
  float len = exp(-b * b * 1.6);
  float box = exp(-pow((a - 0.18) / 0.075, 2.0)) * len;
  float strip = exp(-pow((a - 0.38) / 0.022, 2.0)) * len;
  float wash = exp(-pow((a - 0.2) / 0.45, 2.0)) * 0.05;
  return box * 0.85 + strip * 1.25 + wash;
}

void main() {
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float cssPx = uCss.x / uRes.x;
  float S = max(uCss.x, uCss.y);

  // The flake scars: one per square of a 170 CSS pixel grid, each a shallow oval dish at its own angle and size,
  // lying a little deeper or shallower. The surface is whichever dish is deepest at each point (flaking cuts glass
  // away), so neighbouring dishes meet in sharp curved ridges. For each pixel: the winning dish (1) and the runner-up
  // (2), to tell how far the nearest ridge is.
  float CELL = 210.0;
  // The 4 x 4 squares around the nearest grid corner: far enough that no dish that could win is missed
  vec2 base = floor(px / CELL - 0.5);
  float h1 = 1e4;
  float h2 = 1e4;
  vec2 g1 = vec2(0.0);
  vec2 g2 = vec2(0.0);
  vec2 slope = vec2(0.0);
  vec2 strike = vec2(0.0);
  float rip = 0.0;
  float R1 = CELL;
  vec2 id = vec2(0.0);
  for (int j = -1; j <= 2; j++) {
    for (int i = -1; i <= 2; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      vec2 hc = hash2(cell);
      float hr = hash1(cell + 7.0);
      vec2 centre = (cell + 0.15 + 0.7 * hc) * CELL;
      // Long axis at its own angle (mostly along a diagonal, so the scars look struck from one side), squashed across
      float ang = -0.6 + (hash1(cell + 19.0) - 0.5) * 1.1;
      vec2 dir = vec2(cos(ang), sin(ang));
      vec2 side = vec2(-dir.y, dir.x);
      float R = CELL * (0.8 + 0.4 * hr);
      float squash = 0.42 + 0.26 * hash1(cell + 23.0);
      vec2 d = px - centre;
      vec2 q = vec2(dot(d, dir), dot(d, side) / squash) / R;
      float h = dot(q, q) + hash1(cell + 31.0) * 0.45;
      // The height's gradient, per CSS pixel
      vec2 grad = 2.0 * (q.x * dir + q.y / squash * side) / R;
      if (h < h1) {
        h2 = h1;
        g2 = g1;
        h1 = h;
        g1 = grad;
        // The dish's tilt at this point: steepest at its rim
        slope = 0.36 * (q.x * dir + q.y / squash * side);
        strike = centre - dir * R * 1.05;
        rip = hr;
        R1 = R;
        id = cell;
      } else if (h < h2) {
        h2 = h;
        g2 = grad;
      }
    }
  }
  // How far the nearest ridge is, in CSS pixels: the gap between the two dishes over how fast it closes
  float ridgePx = (h2 - h1) / max(length(g2 - g1), 1e-5);
  float hid = hash1(id + 3.0);

  // Conchoidal ripples: faint rings around the point the flake was struck from, at the scar's end, wider apart as
  // they spread (their phase goes with the square root of the distance). Faint: they shimmer in the reflections
  // rather than draw rings.
  vec2 sd = px - strike;
  float sdist = length(sd);
  float phase = sqrt(sdist) * 9.0 + rip * 6.0;
  slope += (sd / max(sdist, 1.0)) * cos(phase) * 0.006 * smoothstep(20.0, 90.0, sdist) * exp(-sdist / (R1 * 1.4));

  // The ridge line: crisp, about 1.3 CSS pixels wide (never thinner than a screen pixel, so it doesn't shimmer)
  float onRidge = 1.0 - smoothstep(0.0, 1.3 * max(1.0, cssPx), ridgePx);
  vec3 n = normalize(vec3(slope, 1.0));

  // Where the reflection lands on the rig: twice the tilt (a mirror doubles an angle) plus a little of the pixel's
  // place (so a flat patch still shows a gradient), shifted by uTilt
  vec2 at = (px - 0.5 * uCss) / S;
  vec2 e = n.xy * 1.35 + at * 1.45 + uTilt * vec2(0.5, 0.38);
  float light = rig(e);
  // Glass reflects more at a slant (Fresnel)
  float fres = 0.04 + 0.96 * pow(1.0 - n.z, 5.0);
  float refl = light * (0.5 + 6.0 * fres);

  // The ridges are lit silver where the softboxes fall across the slab (only the pixel's place counts, so a whole
  // run of ridges lights together) and are nearly black elsewhere
  vec2 ldir = normalize(vec2(0.78, 0.62));
  float near = dot(at * 1.45 + uTilt * vec2(0.5, 0.38), ldir);
  float ridgeLight = 0.03 + 0.97 * exp(-pow((near - 0.28) / 0.3, 2.0));

  // Glint waves: as each ring passes, faces brighten and ridges flash, each scar at its own moment
  float wave = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 s = uS[i];
    if (s.w <= 0.0) continue;
    float dist = length(px - s.xy);
    float rad = s.z * 950.0;
    float ring = exp(-pow((dist - rad) / (55.0 + 60.0 * hid), 2.0));
    wave += ring * exp(-s.z * 0.9) * s.w;
  }

  // Obsidian's own color: graphite black, each scar a touch different, as its glass is never quite even
  vec3 black = vec3(0.0030, 0.0032, 0.0037) * (0.8 + 0.4 * hid);
  vec3 silver = vec3(0.90, 0.93, 0.97);

  vec3 col = black + silver * refl * 0.42;
  col = mix(col, silver * ridgeLight * 0.75, onRidge * 0.9);
  col += silver * wave * (0.05 + 0.18 * light + 0.9 * onRidge);

  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edgeCol = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, edgeCol) * uHot;

  // In the column the glass is exposed darker (its scars keep their contrast with one another), then held under the
  // ceiling; past 70% of it the light bends smoothly toward it, so highlights still swell instead of clipping
  col *= mix(0.16, 1.0, hot);
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float cap = mix(uCeil, 1.0, hot);
  float knee = cap * 0.7;
  float Lc = L < knee ? L : knee + (cap - knee) * (1.0 - exp(-(L - knee) / (cap - knee)));
  col *= Lc / max(L, 1e-6);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13) * 100.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
