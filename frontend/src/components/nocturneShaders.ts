// The Nocturne theme's picture (NocturneSky.tsx): downtown at night, seen from the pavement looking straight up,
// in black and white, like the photo the theme is from. One pass on the graphics card, no textures.
//
// - It's a real scene, not a painting: fifteen towers (plain boxes, one stacked into a stepped crown and a mast)
//   stand around the camera, and each pixel's line of sight is tested against all of them. So every vertical line
//   runs to the same point overhead, as in a real worm's-eye photo, and when the camera moves (uTilt: a few metres
//   along the street, and a small lean) near towers slide past far ones and the sky. The lens is a stereographic
//   one, which keeps shapes true out to the edge of a wide screen.
// - Light makes the towers solid: a face turned toward the moon catches it (its frame more than its glass, so its
//   grid of floors and bays shows), a face turned away stays black, and every roof line and corner is a thin lit
//   edge. The big tower on the left shows two faces, one of each, meeting at its corner.
// - A wall is nearly black. Its windows are a grid of bays and floors; some are lit, more on some floors than others
//   (cleaners, a late team), each a little different in brightness. Far up, where a window is smaller than a pixel,
//   the grid fades to its average instead of shimmering (the footprint of a pixel on the wall is worked out exactly).
//   Dark glass picks up a faint reflection of the sky, strongest where you look along the wall.
// - The sky: a small moon nearly overhead, behind broken cloud. Thin cloud near the moon glows, thick clumps in
//   front of it stay dark with lit rims, and far from the moon the cloud is only just lighter than the black
//   between. uDrift slides the cloud; uClear (a big tick) parts it around the moon for a moment.
// - A wave (uS) is a ring running out from a point that switches on the windows it crosses. A tick sends one.
// - Where text sits (the page's column, uCol), the picture is exposed darker and then held under uCeil relative
//   luminance, so the theme's text keeps 4.5:1 (nocturne.css). Beside the page, on a wide screen, it shows at full
//   brightness. The two meet over a wide soft ramp, so there's no visible line.
// - uSamples: 1 while moving; 4 for the still frame, so roof lines and far windows are smooth.
// Greys are worked out in linear light and turned into sRGB at the end, with a little dither so the dark sky doesn't
// band. The photo's faint cool cast is kept: black is a blue-black, white a cool white.
//
// scripts/make-nocturne-card.py reads this file to draw the shop card, so keep these as plain template strings.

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
uniform float uT;       // seconds, only for the dither
uniform vec2 uCol;      // the text column's left and right edge, CSS pixels
uniform float uCeil;    // brightest relative luminance allowed in the column
uniform float uHot;     // 1 normally; 0 makes the margins as dim as the column
uniform vec2 uTilt;     // where the camera has moved to, about -1 to 1 each way (0, 0 is at rest)
uniform float uDrift;   // how far the cloud has drifted
uniform float uClear;   // 0 to 1: the cloud parts around the moon
uniform float uSamples; // 1 or 4 samples a pixel
uniform vec4 uS[4];     // waves: x, y (CSS pixels from the top left), age in seconds, strength
varying vec2 v;

// The lens: about 80 degrees from top to bottom of the screen, a wide angle like the photo's
const float F = 0.62;
// How far the camera walks (metres) and leans (screen lengths) at uTilt = 1
const float WALK = 10.0;
const float LEAN = 0.018;
// Where the moon is on the sky's plane, a little off straight up
const vec2 MOON = vec2(0.06, 0.073);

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
  for (int i = 0; i < 5; i++) {
    s += a * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// The nearest wall the line of sight has met so far
float hT;    // how far along it, metres
float hU;    // how far along the wall
vec2 hN;     // which way the wall faces
float hSeed; // which tower and which of its faces
vec4 hStyle; // floor height, bay width (metres), the share of windows lit, how bright they are
float hEdge; // how far along the wall to its nearer corner, metres
float hTop;  // how high this wall goes

// One box: centre c and half-size h on the ground (metres), turned by rot, standing from zr.x up to zr.y
void tower(vec3 ro, vec3 rd, vec2 c, vec2 h, float rot, vec2 zr, float seed, vec4 style) {
  float cs = cos(rot);
  float sn = sin(rot);
  vec2 ol = ro.xy - c;
  vec2 o = vec2(cs * ol.x + sn * ol.y, cs * ol.y - sn * ol.x);
  vec2 d = vec2(cs * rd.x + sn * rd.y, cs * rd.y - sn * rd.x);
  vec2 ad = max(abs(d), vec2(1e-6));
  d = vec2(d.x < 0.0 ? -ad.x : ad.x, d.y < 0.0 ? -ad.y : ad.y);
  vec2 ta = (-h - o) / d;
  vec2 tb = (h - o) / d;
  vec2 tn = min(ta, tb);
  vec2 tf = max(ta, tb);
  float tN = max(max(tn.x, tn.y), (zr.x - ro.z) / rd.z);
  float tF = min(min(tf.x, tf.y), (zr.y - ro.z) / rd.z);
  if (tN < tF && tN > 0.0 && tN < hT) {
    hT = tN;
    bool xf = tn.x > tn.y;
    hU = xf ? o.y + d.y * tN : o.x + d.x * tN;
    float out1 = xf ? (d.x < 0.0 ? 1.0 : -1.0) : (d.y < 0.0 ? 1.0 : -1.0);
    hN = xf ? out1 * vec2(cs, sn) : out1 * vec2(-sn, cs);
    hSeed = seed + (xf ? 0.0 : 0.37) + out1 * 0.11;
    hStyle = style;
    hEdge = (xf ? h.y : h.x) - abs(hU);
    hTop = zr.y;
  }
}

// A tower placed by where its roof shows on screen: roof centre q and half-size s in screen lengths from the point
// overhead, H metres tall
void high(vec3 ro, vec3 rd, vec2 q, vec2 s, float rot, float H, float seed, vec4 style) {
  tower(ro, rd, q * H / F, s * H / F, rot, vec2(0.0, H), seed, style);
}

// How much of a stripe pattern (on from a to b in every unit) a footprint w wide at x covers: the pattern's exact
// average over the footprint, so stripes thinner than a pixel fade to grey instead of shimmering
float stripeArea(float x, float a, float b) {
  return floor(x) * (b - a) + clamp(fract(x), a, b) - a;
}

float stripe(float x, float a, float b, float w) {
  w = max(w, 1e-3);
  return (stripeArea(x + 0.5 * w, a, b) - stripeArea(x - 0.5 * w, a, b)) / w;
}

// Moonlight in a direction: the glow around the moon with no cloud in the way (for reflections in glass)
float moonGlow(vec2 sp) {
  float r = length(sp - MOON);
  return exp(-r * r / 0.012) + 0.3 / (1.0 + r * r / 0.07);
}

// Round blobs: 1 at the middle of each cell's blob, falling to 0 between them
float blobs(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float d = 1.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = vec2(hash1(n + g), hash1(n + g + 71.3));
      vec2 r = g + 0.15 + 0.7 * o - f;
      d = min(d, dot(r, r));
    }
  }
  return 1.0 - sqrt(d);
}

// How thick the cloud is at a point on the sky: round puffs on puffs, heaped like the photo's
float heap(vec2 x) {
  return blobs(x * 1.7) * 0.5 + blobs(x * 3.9 + 7.0) * 0.3 + blobs(x * 8.6 + 19.0) * 0.16;
}

vec3 sky(vec3 rd) {
  // Where the line of sight meets a flat ceiling of cloud
  vec2 sp = rd.xy / rd.z;
  vec2 toMoon = MOON - sp;
  float r = length(toMoon);
  vec2 q = sp * 3.0 + vec2(uDrift, uDrift * 0.35);
  vec2 w = vec2(fbm(q * 1.6 + 4.0), fbm(q * 1.6 + vec2(31.0, 17.0))) - 0.5;
  vec2 qw = q + w * 0.3;
  // In banks, with black sky between
  float bank = (fbm(q * 0.8 + 11.0) - 0.5) * 0.9;
  float fine = fbm(qw * 12.0 + 60.0);
  // A big tick parts the cloud around the moon; and there's always a gap where the moon is, so it shows through
  float part = uClear * exp(-r * r / 0.05);
  float gap = part * 0.5 + 0.2 * exp(-r * r / 0.0014);
  float body = heap(qw) + bank + (fine - 0.5) * 0.14 - gap;
  float cloud = smoothstep(0.52, 0.58, body);
  // How deep into the cloud: its rounded tops are lighter, its hollows and edges darker
  float depth = smoothstep(0.52, 0.9, body);
  // The same a step toward the moon: where the cloud thins that way, this side of the puff faces the light
  float toward = heap(qw + toMoon / max(r, 1e-3) * 0.11) + bank;
  float relief = clamp((body + gap - toward) * 2.6 + 0.45, 0.0, 1.0);

  // Moonlight on the cloud: strong around the moon, falling away across the sky
  float lit = 0.85 / (1.0 + r * r / 0.0045) + 0.03 / (1.0 + r * r / 0.07) + 0.0012;
  float L = cloud * lit * (0.1 + 0.55 * depth + 0.75 * relief * relief) * (0.8 + 0.4 * fine);
  // The moon: small and burnt out, with a glow in the air around it
  float open = 1.0 - cloud;
  float disc = smoothstep(0.013, 0.007, r);
  L += disc * 8.0 * (0.3 + 0.7 * open);
  L += exp(-r * r / 0.0011) * 0.5 + 0.03 / (1.0 + r * r / 0.004) * (0.4 + 0.6 * open);
  L += 0.0008;
  return vec3(0.93, 0.96, 1.08) * L;
}

vec3 wall(vec3 ro, vec3 rd, float pix, float wave) {
  vec3 p = ro + rd * hT;
  float share = hStyle.z;
  // A floodlit crown step keeps where it starts and how tall it is in its style instead (share -1)
  float fh = share < -0.5 ? 6.0 : hStyle.x;
  float bw = share < -0.5 ? 5.0 : hStyle.y;
  // How much of the wall one pixel covers, in bays and in floors: what it covers square-on at this distance,
  // stretched by how steeply the line of sight runs along the wall each way. Never less than a little: the photo's
  // windows are soft, and a soft edge doesn't crawl when the camera moves.
  float along = dot(rd.xy, vec2(-hN.y, hN.x));
  float fu = hT * pix / max(sqrt(1.0 - along * along), 0.05) / bw + 0.1;
  float fv = hT * pix / max(sqrt(1.0 - rd.z * rd.z), 0.05) / fh + 0.14;
  vec2 g = vec2(hU / bw + hash1(vec2(hSeed, 7.0)) * 9.0, p.z / fh);
  vec2 id = floor(g);
  float glass = stripe(g.x, 0.13, 0.87, fu) * stripe(g.y, 0.24, 0.72, fv);

  // Which windows are lit. Most of a tower is dark: light gathers in patches (a floor or two of a late team, the
  // cleaners working along a corridor), in short runs of neighbouring bays.
  float rowR = hash1(vec2(id.y * 1.3 + 3.0, hSeed * 91.7));
  float busy = rowR > 0.8 ? 3.0 : rowR < 0.45 ? 0.08 : 1.0;
  float patch = smoothstep(0.42, 0.7, noise(vec2(id.x / 5.0, id.y / 7.0) + hSeed * 13.0));
  float pRow = clamp(share * busy * (0.2 + 2.6 * patch), 0.0, 0.8);
  float r = hash1(vec2(floor(id.x / 3.0 + rowR * 3.0), id.y) + hSeed * 37.0) * 0.6 + hash1(id + hSeed * 53.0) * 0.4;
  float on = step(1.0 - pRow - wave * 0.8, r) * step(-0.5, share);
  float lit = on * (0.35 + 0.65 * hash1(id * 1.7 + hSeed * 11.0));
  // Nothing is lit in the lowest floors (lobbies and plant rooms); the photo has no windows that close
  float low = smoothstep(50.0, 120.0, p.z);
  // Seen from below, a lit office shows its ceiling lights: brighter toward the top of the pane
  lit *= 0.7 + 0.6 * smoothstep(0.2, 0.75, fract(g.y));
  // Too far up to tell windows apart: the floor's average, then the wall's
  float meanRow = min(0.8, pRow + wave * 0.8) * 0.67 * step(-0.5, share);
  lit = mix(lit, meanRow, smoothstep(0.55, 1.6, fu));
  lit = mix(lit, clamp(share * (0.2 + 2.6 * patch) + wave * 0.8, 0.0, 0.8) * 0.67, smoothstep(0.6, 1.8, fv));

  // The wall itself: almost black, a shade lighter higher up, where the moon's haze reaches it
  float up = smoothstep(0.0, 700.0, p.z);
  float facing = 0.55 + 0.45 * dot(hN, vec2(0.6, 0.8));
  vec3 col = vec3(0.0009, 0.00095, 0.0011) * (0.5 + facing) * (0.5 + 1.8 * up);
  // What makes a tower a solid thing and not a flat shape: the faces turned toward the moon catch its light (their
  // frames more than their glass, so the grid of floors and bays shows, running to the point overhead) while the
  // faces turned away stay black; and the roof line and each corner catch it as a thin edge.
  vec3 moonCol = vec3(0.93, 0.96, 1.08);
  float toMoon = max(dot(hN, normalize(MOON)), 0.0);
  col += moonCol * toMoon * (0.0095 - 0.0065 * glass) * (0.35 + 0.9 * up);
  float wideU = (fu - 0.1) * bw;
  float wideV = (fv - 0.14) * fh;
  float corner = (1.0 - smoothstep(0.0, 0.7 + wideU, hEdge)) * 0.7 / (0.7 + wideU);
  float roof = (1.0 - smoothstep(0.0, 2.4 + wideV, hTop - p.z)) * 2.4 / (2.4 + wideV);
  col += moonCol * (corner * 0.02 + roof * (0.012 + 0.03 * toMoon)) * (0.3 + 0.9 * up);
  // Thin lighter lines where floors meet, and the piers between bays
  col += vec3(0.0014) * stripe(g.y, 0.0, 0.08, fv) * (0.3 + up) * facing;
  col += vec3(0.0018) * stripe(g.x, 0.0, 0.07, fu) * (0.3 + up) * facing;
  // Dark glass reflects the sky behind you, most where you look along the wall
  vec3 n = vec3(hN, 0.0);
  vec3 rr = reflect(rd, n);
  float fres = pow(1.0 - abs(dot(rd, n)), 3.0);
  float seen = moonGlow(rr.xy / max(rr.z, 0.05));
  col += vec3(0.93, 0.96, 1.08) * seen * glass * (0.003 + 0.05 * fres);
  // The lit windows, and a little of their light on the frame around them
  float spill = stripe(g.x, 0.0, 1.0, fu + 0.5) * stripe(g.y, 0.1, 0.84, fv + 0.25);
  col += vec3(1.0, 0.99, 0.96) * lit * low * (glass + spill * 0.1) * hStyle.w;
  // The stepped tower's crown is floodlit from its setbacks: brightest at the top of each step
  float crown = step(share, -0.5);
  float climb = clamp((p.z - hStyle.x) / hStyle.y, 0.0, 1.0);
  col += vec3(0.95, 0.97, 1.05) * crown * (0.014 + 0.34 * climb * climb * climb);
  // A little night haze with distance, so far towers sit behind near ones
  float haze = 1.0 - exp(-hT / 3600.0);
  col = mix(col, vec3(0.004, 0.0043, 0.005), haze);
  return col;
}

vec3 shade(vec2 px) {
  // One screen height is one length, whatever the shape of the screen: a phone sees the middle strip of the scene,
  // like the photo, and a wide screen sees more towers to either side (but never a lens wider than about 120 degrees)
  float S = max(uCss.y, uCss.x / 2.2);
  vec2 at = vec2(px.x - 0.5 * uCss.x, 0.5 * uCss.y - px.y) / S;
  // The point overhead sits a little above the middle
  at.y -= 0.05;
  // The lens keeps shapes true all the way out (a stereographic lens, as worm's-eye photos of towers often use):
  // an ordinary wide lens stretches whatever is near the edge of a wide screen, so the windows there came out the
  // size of a hand. Near the middle the two are the same; toward the edges the towers lean in a little.
  vec2 aim = at + uTilt * LEAN;
  float rr = length(aim);
  float ang = 2.0 * atan(rr / (2.0 * F));
  vec3 rd = vec3(aim / max(rr, 1e-5) * sin(ang), cos(ang));
  vec3 ro = vec3(uTilt * WALK, 0.0);
  // The angle one pixel covers, here
  float pix = uCss.x / uRes.x / S / (F * (1.0 + rr * rr / (4.0 * F * F)));

  hT = 1e9;
  // floor height, bay width, share lit, brightness
  vec4 office = vec4(5.6, 5.0, 0.1, 0.34);
  vec4 sparse = vec4(6.0, 5.6, 0.07, 0.4);
  vec4 banded = vec4(5.0, 6.4, 0.24, 0.4);
  vec4 dark = vec4(5.6, 4.6, 0.035, 0.26);
  vec4 slim = vec4(5.0, 4.0, 0.06, 0.3);

  // The photo's towers: the big one coming in corner-on from the left (placed so two of its faces show, a narrow
  // moonlit one and a wide dark one, meeting at the corner), the one from the top right whose corner nearly meets
  // it by the moon, a dark one behind that on the right, and along the bottom a stepped tower with a
  // lit crown between a banded block on the right and a smaller one on the left.
  high(ro, rd, vec2(-0.343, 0.047), vec2(0.2, 0.2), -0.873, 700.0, 1.0, office);
  high(ro, rd, vec2(0.261, 0.359), vec2(0.2, 0.3), 0.244, 660.0, 4.0, sparse);
  high(ro, rd, vec2(0.36, -0.09), vec2(0.15, 0.09), -0.25, 500.0, 5.0, dark);
  high(ro, rd, vec2(0.3, -0.33), vec2(0.2, 0.15), 0.08, 430.0, 6.0, banded);
  high(ro, rd, vec2(-0.2, -0.42), vec2(0.07, 0.12), 0.2, 380.0, 9.0, banded);
  // The stepped tower: the shaft, two steps of crown and a mast
  tower(ro, rd, vec2(-14.0, -233.0), vec2(33.0, 33.0), 0.05, vec2(0.0, 600.0), 8.0, slim);
  tower(ro, rd, vec2(-14.0, -233.0), vec2(21.0, 21.0), 0.05, vec2(600.0, 720.0), 8.3, vec4(600.0, 120.0, -1.0, 0.0));
  tower(ro, rd, vec2(-14.0, -233.0), vec2(10.0, 10.0), 0.05, vec2(720.0, 840.0), 8.6, vec4(720.0, 120.0, -1.0, 0.0));
  tower(ro, rd, vec2(-14.0, -233.0), vec2(1.7, 1.7), 0.05, vec2(840.0, 1010.0), 8.9, vec4(760.0, 250.0, -1.0, 0.0));
  // Farther out, the blocks a wide screen sees to either side
  high(ro, rd, vec2(-0.66, 0.44), vec2(0.16, 0.2), 0.3, 420.0, 2.0, dark);
  high(ro, rd, vec2(-0.62, -0.36), vec2(0.15, 0.2), 0.1, 400.0, 10.0, office);
  high(ro, rd, vec2(0.85, -0.3), vec2(0.16, 0.3), 0.05, 400.0, 12.0, sparse);
  high(ro, rd, vec2(-0.03, -0.85), vec2(0.6, 0.1), 0.0, 260.0, 14.0, office);
  high(ro, rd, vec2(0.95, 0.4), vec2(0.2, 0.2), 0.4, 420.0, 15.0, office);
  high(ro, rd, vec2(-1.05, -0.02), vec2(0.2, 0.2), 0.2, 380.0, 16.0, banded);

  // Waves: as each ring passes, the windows it crosses come on
  float wave = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 s = uS[i];
    if (s.w <= 0.0) continue;
    float dist = length(px - s.xy);
    float rad = s.z * 700.0;
    wave += exp(-pow((dist - rad) / 110.0, 2.0)) * exp(-s.z * 0.8) * s.w;
  }

  if (hT < 1e8) return wall(ro, rd, pix, wave);
  return sky(rd);
}

void main() {
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float cssPx = uCss.x / uRes.x;
  vec3 col;
  if (uSamples > 1.5) {
    // Four samples in a turned square, so roof lines at any angle come out smooth
    col = shade(px + cssPx * vec2(0.125, 0.375));
    col += shade(px + cssPx * vec2(-0.375, 0.125));
    col += shade(px + cssPx * vec2(0.375, -0.125));
    col += shade(px + cssPx * vec2(-0.125, -0.375));
    col *= 0.25;
  } else {
    col = shade(px);
  }

  // The photo's dark corners
  vec2 vg = (px / uCss - 0.5) * 2.0;
  col *= 1.0 - 0.3 * smoothstep(0.5, 1.5, dot(vg, vg));

  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edgeCol = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, edgeCol) * uHot;

  // Beside the page the night shows as it is, only bending the brightest light (the moon) smoothly into white.
  // In the column every brightness is squeezed under the ceiling along one smooth curve that only the moon's disc
  // reaches the top of, so the moon is still the brightest thing, then the cloud around it, then the windows, and
  // nothing clips flat. Black stays black.
  float Lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float open = Lum < 0.6 ? Lum : 0.6 + 0.4 * (1.0 - exp(-(Lum - 0.6) / 0.4));
  float held = uCeil * pow(min(Lum / 5.0, 1.0), 0.33) * Lum / (Lum + 0.006);
  col *= mix(held, open, hot) / max(Lum, 1e-6);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13) * 100.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
