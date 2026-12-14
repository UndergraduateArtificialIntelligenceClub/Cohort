// The Moonstone theme's picture (MoonstoneSky.tsx): slabs of faceted moonstone crystal set in black, like a piece of
// moon-lit gear. One pass on the graphics card, no textures.
//
// - The crystal is two layers of small cells (Voronoi patterns), each cell a low pyramid or pit whose flat faces lean
//   toward its neighbours, with hairline creases between them, so it reads as crumpled quartz rather than a flat
//   mosaic. The slabs are the ridges of warped noise, nudged a little per face, so their edges break along faces
//   like real broken stone.
// - The light: a moon that hangs above the stone (uTilt moves it). Every facet is shaded by it, so when it moves the
//   facets light up and go dark in turn, and the ones that face it just right flash white. Around where it hangs, a
//   milky blue sheen floats in the crystal: moonstone's adularescence. MoonstoneSky.tsx moves the moon when you
//   scroll or point, so the stone turns like a gem in your hand, and holds it still otherwise.
// - A glint wave (uS) is a ring that runs out from a point and makes the facets it passes flash, one after another.
//   A big tick sends one out from the checkmark.
// - Where text sits (the page's column, uCol), the stone is exposed darker and then held under uCeil relative
//   luminance, so the theme's text keeps 4.5:1 (moonstone.css). Beside the page, on a wide screen, it shows at full
//   brightness, with the white glints blooming. The two meet over a wide soft ramp, so there's no visible line.
// Colors are worked out in linear light and turned into sRGB at the end, with a little dither so the dark gradients
// don't band. No pure black or white: the darkest is a blue-black, the brightest glint an icy white.
//
// scripts/make-moonstone-card.py reads this file to draw the shop card, so keep these as plain template strings.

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
uniform vec2 uTilt;  // where the moon has swung to, about -1 to 1 each way (0, 0 is at rest)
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

// A layer of crystal: the cells of a Voronoi pattern, each one a low pyramid (or a pit) whose faces lean toward
// its neighbours, so the cell splits into flat triangular faces that catch the light differently, like crumpled
// quartz. Returns the face's lean (xy, about -1 to 1) and how far this pixel is from the nearest crease (z, in cell
// units). id gets the cell, for anything random about it.
vec3 crystal(vec2 x, out vec2 id) {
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
  float up = hash1(id + 5.0) < 0.62 ? 1.0 : -1.0;
  float slope = 0.45 + 0.75 * hash1(id + 9.0);
  // The face leans toward the neighbour it shares this side with, plus a random tip for the whole cell
  vec2 lean = normalize(r1 - r2) * slope * up + (hash2(id + 31.0) - 0.5) * 0.7;
  return vec3(lean, sqrt(d2) - sqrt(d1));
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec2 px = vec2(v.x * uCss.x, (1.0 - v.y) * uCss.y);
  float cssPx = uCss.x / uRes.x;
  float S = max(uCss.x, uCss.y);

  // Two layers of crystal, big faces about 26 CSS pixels across and small ones about 10, each sheared a little so
  // they look cut rather than round. Where both have a crease the stone folds; their leans add up.
  vec2 id;
  vec2 idS;
  vec3 big = crystal(mat2(1.0, 0.2, -0.1, 1.0) * px / 26.0, id);
  vec3 small = crystal(mat2(0.95, -0.15, 0.22, 1.0) * px / 10.0 + 40.0, idS);
  float r1 = hash1(id + 17.0);
  float r2 = hash1(idS + 53.0);

  // Which parts are crystal: the ridges of warped noise, cut off at each big face so slab edges break along faces
  vec2 q = px / 300.0;
  vec2 w = vec2(fbm(q * 0.8 + 3.1), fbm(q * 0.8 + 8.7)) - 0.5;
  float body = fbm(q * 1.1 + w * 1.6 + 2.0) + (r1 - 0.5) * 0.05;
  float slab = smoothstep(0.525, 0.535, body);
  // How deep into a slab: its middle is lighter, its edges darker, as on the reference's rounded parts
  float depth = smoothstep(0.53, 0.66, body);

  vec3 n = normalize(vec3(big.xy + small.xy * 0.55, 1.0));
  // The moon: a light hanging above the stone, up and to the left at rest (as the reference is lit), swinging with
  // uTilt, with a second, fainter light from the same side so faces away from the moon aren't all black. Each face
  // sees the moon from its own place, so the bright patch sits where the moon is and moves with it.
  vec2 moon = vec2(0.24, 0.2) * uCss + uTilt * vec2(0.55, 0.45) * uCss;
  vec3 toMoon = normalize(vec3(moon - px, 0.0) * vec3(1.0, -1.0, 1.0) + vec3(0.0, 0.0, 0.42 * S));
  vec3 L2 = normalize(vec3(-0.6 + uTilt.x * 1.1, 0.7 - uTilt.y * 1.1, 0.55));
  float diff = 0.6 * max(dot(n, toMoon), 0.0) + 0.4 * max(dot(n, L2), 0.0);
  diff = diff * diff * diff;
  vec3 H = normalize(toMoon + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, H), 0.0), 140.0);

  // Moonstone's sheen: a milky blue glow floating in the crystal around the moon, broken up by the facets
  float md = length((px - moon) / vec2(1.0, 0.7)) / S;
  float face = max(dot(n, toMoon), 0.0);
  // It's light from inside the stone, so it billows (a cloud of noise) and sits deeper than the facets: tilting
  // slides the cloud further than the surface, the way the glow in a real moonstone swims under it
  float cloud = smoothstep(0.3, 0.75, fbm(px / 240.0 + uTilt * vec2(1.6, 1.2) + 21.0));
  float sheen = exp(-md * md * 8.0) * (0.3 + 0.7 * face * face) * (0.35 + 0.9 * cloud);
  float halo = exp(-md * md * 3.0);

  // Glint waves: as each ring passes, the stone brightens and some faces flash white, each at its own moment (its
  // own ring width), so they go off one after another rather than as a line
  float wave = 0.0;
  float wash = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 s = uS[i];
    if (s.w <= 0.0) continue;
    float dist = length(px - s.xy);
    float r = s.z * 900.0;
    float ring = exp(-pow((dist - r) / (60.0 + 70.0 * r2), 2.0));
    float fade = exp(-s.z * 0.8) * s.w;
    wave += ring * fade * (0.25 + 2.2 * smoothstep(0.55, 0.9, hash1(idS + id)));
    wash += exp(-pow((dist - r) / 120.0, 2.0)) * fade;
  }

  // The creases: dark hairlines, deeper between the big faces than the small ones
  float seam = min(mix(1.0, smoothstep(0.0, 0.05 * max(1.0, cssPx), big.z), 0.55), mix(1.0, smoothstep(0.0, 0.1 * max(1.0, cssPx), small.z), 0.35));

  // Steel-blue crystal, from a dark facet up to pale silver-blue; icy white glints; a moonlit blue sheen
  vec3 steel = mix(vec3(0.018, 0.026, 0.050), vec3(0.090, 0.130, 0.215), r1 * 0.5 + r2 * 0.2 + depth * 0.3);
  vec3 pale = vec3(0.36, 0.50, 0.88);
  vec3 ice = vec3(0.80, 0.88, 1.0);
  vec3 blue = vec3(0.14, 0.30, 1.0);

  vec3 crystal = steel * 0.25 + mix(steel, pale, 0.6) * diff * 1.9;
  crystal += blue * sheen * 0.9 + ice * sheen * sheen * 0.25;
  crystal += ice * (spec * 1.4 + wave * 1.6);
  crystal *= mix(0.55, 1.0, depth);
  crystal *= mix(0.12, 1.0, seam);

  // The black it's set in: blue-black, with the moon's light falling faintly on it
  vec3 col = vec3(0.0018, 0.0024, 0.0042);
  col += vec3(0.0016, 0.0030, 0.0090) * halo;

  col = mix(col, crystal, slab);
  col += (blue * 0.03 + ice * 0.012) * wash;

  // How far into the margins this pixel is: 0 in the column, 1 well outside it
  float edge = max(uCol.x - px.x, px.x - uCol.y);
  float hot = smoothstep(0.0, 190.0, edge) * uHot;

  // In the column the stone is exposed darker (its facets keep their contrast with one another), then held under
  // the ceiling; past 70% of it, the light bends smoothly toward it, so glints still swell instead of clipping
  col *= mix(0.13, 0.85, hot);
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float cap = mix(uCeil, 1.0, hot);
  float knee = cap * 0.7;
  float Lc = L < knee ? L : knee + (cap - knee) * (1.0 - exp(-(L - knee) / (cap - knee)));
  col *= Lc / max(L, 1e-6);

  // The sheen's color: moonstone blue at the same brightness, so it can glow vividly even where the stone is held
  // dark (blue adds little to luminance) without costing the text any contrast
  vec3 adular = vec3(0.11, 0.32, 1.0);
  float tint = min(sheen * 1.5, 1.0) * slab * 0.62;
  col = mix(col, adular * (Lc / dot(adular, vec3(0.2126, 0.7152, 0.0722))), tint);

  vec3 c = toSrgb(col);
  c += (hash1(gl_FragCoord.xy + fract(uT * 7.13) * 100.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
