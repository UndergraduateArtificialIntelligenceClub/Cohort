import { useEffect, useRef } from "react";
import { BURST_EVENT, type BurstDetail } from "../lib/confetti";
import { FS, MOON_FS, VS } from "./batFlockShaders";

// The Bat Flock theme's night and its flock (lib/shop.ts, public/skins/batflock.css). Loaded only while Bat Flock is
// on (BatFlock.tsx), so nobody else downloads it.
//
// Behind the page is a moonlit night, drawn by the graphics card (batFlockShaders.ts): a small, ashen waning moon
// in a dim hazy corona, thin clouds drifting across it, stars and a faint Milky Way, and violet light rising from
// the bottom. Only sky, no ground. The clouds drift and the stars twinkle, all the time.
//
// Soon after the theme goes on, and then every 30 to 60 seconds, a flock flies across in front of the night. Violet
// light swells in from the side it comes from (or up from the bottom, when the bats rise), lighting the clouds, the
// nav's rim lights up, 28 to 64 bats pour through, and it all fades back. About half the flocks that cross fly past
// the moon, so the nearest show black against it. A big tick (the confetti's cohort:burst event) sends a flock up
// from below the checkmark. The bats are drawn in depth: far ones small, slow and hazy, near ones big, fast, black,
// with violet light on their top edge. Each flaps at its own rate, glides now and then, banks into its turns, and
// the whole flock rolls like a wave. Sometimes one shoots past close up.
//
// It moves all the time, so it's built like Arcane's stone to stay cheap:
// - The sky is one canvas, one pass, no textures, about half a million pixels whatever the screen, stretched to
//   fit, at most 24 frames a second, with fewer pixels if the device falls behind. The moon's disc is drawn again
//   on a small canvas of its own at the screen's full sharpness (at most about 60,000 pixels), so it isn't soft. The page scrolls over it without
//   repainting it, and the theme turns off the frosted-glass blur, which would have to be redone every frame.
// - The bats are a few dozen filled shapes on a second canvas, there only while a flock flies (about 4 seconds),
//   kept to about 2 million pixels so even a big screen stays cheap.
// - A hidden tab draws nothing and never starts a flock. Reduce motion draws one still night and no flocks.
// If WebGL isn't there, the flocks still fly over the theme's still background (body::before).

// When flocks come: soon after the theme goes on (so trying it in the shop shows it), then every 30 to 60 seconds
const FIRST_MS = 1500;
const BETWEEN_MS: [number, number] = [30_000, 60_000];
// A big tick sends a flock up only this long after the last one has gone, so ticking a list doesn't make a swarm
const TICK_GAP_MS = 6000;
// How long the light takes to fade after the last bat has gone
const TAIL_MS = 700;
// The bats' canvas's most pixels: past this it's drawn a little softer instead of costing more
const MAX_PIXELS = 2_200_000;
// The night: frames a second, pixels drawn (before quality) and the least quality it drops to
const FPS = 24;
const BUDGET = 520_000;
const MIN_QUALITY = 0.35;
// Where text sits, the night is held under this relative luminance, so every text color in batflock.css keeps 4.5:1
// (they're checked against 0.072, which leaves a margin for the stretching between pixels and the dither)
const CEIL = 0.066;
// The widest the page's column gets (the nav's 1200px, padded as measureColumn pads it). The moon is placed by the
// window's size alone, beside the widest column, so it doesn't jump from page to page.
const WIDEST = 1232;

type Pt = [number, number];
type Way = "left" | "right" | "rise";
type Moon = { x: number; y: number; r: number };

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// A rough bell curve from -1 to 1, so most bats stay near the middle of the flock
const bell = () => (Math.random() + Math.random() + Math.random()) / 1.5 - 1;

// Where the moon hangs: small and high on the right. When the window leaves room beside the widest page it hangs
// there, in the margin, where it can shine at full strength; otherwise it's over the page, turned down to fit.
function placeMoon(w: number, h: number): Moon {
  const room = w - Math.min(w, (w + WIDEST) / 2);
  const r = (room - 90) / 2;
  if (r >= 34) {
    const size = Math.min(r, 54);
    return { x: w - room + 70 + (room - 90) / 2, y: Math.max(h * 0.2, size + 80), r: size };
  }
  // Up in the header row, at the page's right edge, where it's covered least
  const size = clamp(Math.min(w, h) * 0.055, 30, 48);
  return { x: w - size - 40, y: Math.max(h * 0.18, size + 70), r: size };
}

// How far an element's box is from the left of the page, ignoring transforms: a page sliding in (.page-slot in
// index.css) would otherwise read as a column that's somewhere else for a moment
function leftOf(el: HTMLElement) {
  let x = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) x += e.offsetLeft;
  return x;
}

// The text column: the page, the nav and the footer's text, padded a little. The night is held dark inside it;
// beside it, on a wide screen, the moon and its light show at full strength. Null: nothing found, so hold it down
// everywhere.
function measureColumn(): [number, number] | null {
  let left = Infinity;
  let right = -Infinity;
  for (const el of document.querySelectorAll<HTMLElement>(".page, .nav, .site-footer > *")) {
    if (!el.offsetWidth) continue;
    const x = leftOf(el);
    left = Math.min(left, x);
    right = Math.max(right, x + el.offsetWidth);
  }
  return left < right ? [left - 16, right + 16] : null;
}

// ---------- The bat ----------

// A bat seen from the front, wingspan 2 (x from -1 to 1), as a filled shape. flap is -1 (wings down) to 1 (wings
// up); the wings narrow at either end of the beat, as they swing toward or away from you. Frontend/scripts/make-
// batflock.py draws the same shape for the shop card.
// Every piece is drawn clockwise, so where they overlap they join instead of cutting holes.
function wing(flap: number): { start: Pt; curves: [Pt, Pt][] } {
  const span = 1 - 0.28 * Math.abs(flap);
  const tip: Pt = [span, -0.04 - 0.6 * flap];
  const wrist: Pt = [0.47 * span, -0.2 - 0.28 * flap];
  // Where the finger bones reach the wing's trailing edge, from the tip back to the body
  const edge: Pt[] = [
    [0.8 * span, 0.09 - 0.42 * flap],
    [0.56 * span, 0.17 - 0.27 * flap],
    [0.31 * span, 0.2 - 0.13 * flap],
    [0.07, 0.15],
  ];
  const curves: [Pt, Pt][] = [
    // The arm, arching up from the shoulder to the wrist, then out to the tip
    [[0.24 * span, wrist[1] - 0.1], wrist],
    [[0.74 * span, (wrist[1] + tip[1]) / 2 - 0.07], tip],
  ];
  // Between each pair of fingers the skin pulls in toward the wrist: the scalloped edge that makes it a bat
  let from = tip;
  for (const to of edge) {
    const mid: Pt = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    curves.push([[mid[0] + (wrist[0] - mid[0]) * 0.3, mid[1] + (wrist[1] - mid[1]) * 0.3], to]);
    from = to;
  }
  return { start: [0.07, -0.1], curves };
}

function batPath(flap: number): Path2D {
  const p = new Path2D();
  const { start, curves } = wing(flap);
  // Right wing as it is
  p.moveTo(start[0], start[1]);
  for (const [c, e] of curves) p.quadraticCurveTo(c[0], c[1], e[0], e[1]);
  p.closePath();
  // Left wing: mirrored and traced backwards, so it's clockwise too
  const ends = [start, ...curves.map(([, e]) => e)];
  p.moveTo(-ends[ends.length - 1][0], ends[ends.length - 1][1]);
  for (let i = curves.length - 1; i >= 0; i--) p.quadraticCurveTo(-curves[i][0][0], curves[i][0][1], -ends[i][0], ends[i][1]);
  p.closePath();
  // Body, head and ears
  p.ellipse(0, 0.03, 0.085, 0.19, 0, 0, Math.PI * 2);
  p.moveTo(0.075, -0.15);
  p.arc(0, -0.15, 0.075, 0, Math.PI * 2);
  for (const side of [1, -1]) {
    const ear: Pt[] = [
      [0.015, -0.19],
      [0.07, -0.32],
      [0.072, -0.16],
    ];
    const pts = side === 1 ? ear : [...ear].reverse();
    p.moveTo(pts[0][0] * side, pts[0][1]);
    for (const [x, y] of pts.slice(1)) p.lineTo(x * side, y);
    p.closePath();
  }
  return p;
}

// The shapes for 41 steps of the wing beat, made once and reused by every bat
const STEPS = 40;
let shapes: Path2D[] | null = null;
const shapeFor = (flap: number) => {
  shapes ??= Array.from({ length: STEPS + 1 }, (_, i) => batPath((i / STEPS) * 2 - 1));
  return shapes[Math.round(((clamp(flap, -1, 1) + 1) / 2) * STEPS)];
};

// ---------- The flock ----------

type Bat = {
  // 0 far away, 1 close; a bat that shoots past close up is more than 1
  z: number;
  size: number;
  // Seconds after the flock starts that it enters, and how long it takes to cross
  delay: number;
  dur: number;
  // Where it is at t (0 to 1 across), in pixels
  at: (t: number) => Pt;
  flapHz: number;
  flapAt: number;
  glideAt: number;
  fill: string;
  alpha: number;
  // Violet light on its top edge, for the near ones (null: too far to catch it)
  rim: string | null;
  // A close one moves so fast it leaves a trace
  streak: boolean;
};

// The flock, and its light: where it's centred and how far it reaches, in CSS pixels
type Flock = { way: Way; bats: Bat[]; seconds: number; light: { x: number; y: number; r: number } };

// Far bats take on the light's violet, near ones are black
const FAR: [number, number, number] = [42, 23, 72];
const NEAR: [number, number, number] = [5, 2, 9];
const shade = (z: number) => {
  const t = clamp(z, 0, 1);
  return `rgb(${FAR.map((f, i) => Math.round(lerp(f, NEAR[i], t))).join(",")})`;
};

// A flock across a w x h sky. from: a big tick's x, to rise from below it.
function makeFlock(w: number, h: number, moon: Moon, from?: number): Flock {
  const roll = Math.random();
  const way: Way = from !== undefined ? "rise" : roll < 0.38 ? "left" : roll < 0.76 ? "right" : "rise";
  // Smaller bats, and fewer, on a phone
  const scale = 0.6 + 0.4 * Math.min(1, w / 900);
  const count = clamp(Math.round((w * h) / 15000), 28, 64);
  // About half the crossing flocks fly past the moon, so the nearest show black against it
  const band = Math.random() < 0.5 ? clamp(moon.y + bell() * moon.r * 1.2, h * 0.15, h * 0.7) : h * rand(0.3, 0.62);
  // How much a crossing flock climbs (or sinks) from one side to the other
  const climb = rand(-0.2, 0.1) * h;
  const margin = 80 * scale;
  const middle = from ?? w * 0.5;
  const bats: Bat[] = [];

  const bat = (z: number, delay: number): Bat => {
    const near = clamp(z, 0, 1);
    const size = lerp(11, 46, near ** 1.3) * scale * (z > 1 ? z * 2.1 : 1) * rand(0.88, 1.12);
    let dur = (z > 1 ? 1.05 : lerp(3.3, 1.7, near)) * rand(0.9, 1.1);
    const sway = rand(8, 24) * lerp(0.7, 1.5, near) * scale;
    const swayHz = rand(0.6, 1.5);
    const swayAt = rand(0, Math.PI * 2);
    const m = margin + size;
    let at: (t: number) => Pt;
    if (way === "rise") {
      // Pouring up from below and fanning out, like bats leaving a cave at dusk
      const x0 = clamp(middle + bell() * w * 0.2, 0, w);
      const angle = -Math.PI / 2 + bell() * 0.95 + (x0 / w - 0.5) * 0.6;
      // Far enough to be off the screen (over the top or out a side) when it's done, so none blinks out in view
      const up = (h + 2 * m) / -Math.sin(angle);
      const side = Math.cos(angle) > 0 ? (w + m - x0) / Math.cos(angle) : (x0 + m) / -Math.cos(angle);
      const reach = Math.min(up, side) + m + sway * 1.6;
      // The same speed whichever way it goes
      dur *= (0.9 * reach) / (h + 2 * m);
      at = (t) => {
        const d = reach * t ** 1.12;
        return [x0 + Math.cos(angle) * d + Math.sin(t * Math.PI * 2 * swayHz + swayAt) * sway * 1.6, h + m + Math.sin(angle) * d];
      };
    } else {
      const dir = way === "left" ? 1 : -1;
      const y0 = band + bell() * h * 0.26 * lerp(1, 0.75, near);
      at = (t) => {
        const x = dir === 1 ? -m + (w + 2 * m) * t : w + m - (w + 2 * m) * t;
        return [x, y0 + climb * t + Math.sin(t * Math.PI * 2 * swayHz + swayAt) * sway];
      };
    }
    return {
      z,
      size,
      delay,
      dur,
      at,
      // Small bats beat their wings fast, big ones slower
      flapHz: lerp(9.5, 5.5, near) * rand(0.85, 1.15),
      flapAt: rand(0, Math.PI * 2),
      glideAt: rand(0, Math.PI * 2),
      fill: shade(z),
      alpha: lerp(0.62, 1, near),
      rim: near > 0.42 ? `rgba(206, 168, 255, ${lerp(0.3, 0.8, (near - 0.42) / 0.58).toFixed(2)})` : null,
      streak: z > 1,
    };
  };

  // They come in loose bunches over the first second and a half, not one even stream
  for (let i = 0; i < count; i++) {
    const bunch = Math.floor((i / count) * 5);
    bats.push(bat(Math.random() ** 1.7, bunch * 0.28 + rand(0, 0.4)));
  }
  // Now and then one shoots past close up
  if (Math.random() < 0.55) bats.push(bat(rand(1.15, 1.45), rand(0.35, 0.9)));
  // Far ones first, so near ones fly in front of them
  bats.sort((a, b) => a.z - b.z);

  const seconds = Math.max(...bats.map((b) => b.delay + b.dur));
  const reach = Math.max(w, h);
  const light =
    way === "rise"
      ? { x: middle, y: h * 1.05, r: reach * 0.7 }
      : { x: way === "left" ? w * 0.1 : w * 0.9, y: band, r: reach * 0.6 };
  return { way, bats, seconds, light };
}

// ---------- Flying one ----------

type Flight = {
  // Draws the bats at now; false once the last one has gone and the light has faded
  step: (now: number) => boolean;
  // The flock's light at now, for the night's shader: x, y, radius and strength
  light: (now: number) => [number, number, number, number];
  remove: () => void;
};

// Puts a flock on the page (a canvas in sky, over the night) and gets it ready to fly
function launch(sky: HTMLElement, moon: Moon, from?: number): Flight {
  const box = sky.getBoundingClientRect();
  const w = box.width;
  const h = box.height;
  const flock = makeFlock(w, h, moon, from);

  const canvas = document.createElement("canvas");
  canvas.className = "bf-bats";
  const k = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  sky.append(canvas);
  const ctx = canvas.getContext("2d");

  // The nav's rim lights up as they arrive (public/skins/batflock.css)
  const rims = [...document.querySelectorAll<HTMLElement>(".nav, .bottom-tabs")];
  rims.forEach((el) => el.classList.add("bf-lit"));
  const unlight = window.setTimeout(() => rims.forEach((el) => el.classList.remove("bf-lit")), 1200);

  const begin = performance.now();
  const total = flock.seconds * 1000 + TAIL_MS;
  let cleared = false;

  // The light swells in, holds while the bats pass and fades after the last one, drifting the way they fly
  const light = (now: number): [number, number, number, number] => {
    const e = clamp((now - begin) / total, 0, 1);
    const strength = e < 0.12 ? e / 0.12 : e < 0.55 ? lerp(1, 0.9, (e - 0.12) / 0.43) : lerp(0.9, 0, (e - 0.55) / 0.45);
    const drift = flock.way === "left" ? w * 0.08 : flock.way === "right" ? -w * 0.08 : 0;
    const rise = flock.way === "rise" ? -h * 0.04 : 0;
    return [flock.light.x + drift * e, flock.light.y + rise * e, flock.light.r, strength];
  };

  const step = (now: number) => {
    const s = (now - begin) / 1000;
    if (s * 1000 > total) return false;
    if (!ctx) return true;
    if (s > flock.seconds) {
      // The last bat has gone: clear once and let the light finish fading, with nothing drawn meanwhile
      if (!cleared) {
        cleared = true;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      return true;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // The whole flock rolls a little, like a wave passing through it
    const roll = (x: number) => Math.sin(s * 1.7 + x * 0.006) * 9;

    for (const b of flock.bats) {
      const t = (s - b.delay) / b.dur;
      if (t < 0 || t > 1) continue;
      const [x, y0] = b.at(t);
      const y = y0 + roll(x) * (0.5 + Math.min(b.z, 1));
      const [x2, y2] = b.at(Math.min(1, t + 0.01));
      const dx = x2 - x;
      const dy = y2 + roll(x2) * (0.5 + Math.min(b.z, 1)) - y;
      const len = Math.hypot(dx, dy) || 1;
      // Leaning into the way it's going, more as it climbs or dives
      const bank = clamp(0.3 * (dx / len) + 0.55 * Math.atan2(dy, Math.abs(dx) + 1e-3) * Math.sign(dx) * (Math.abs(dx) / len), -0.6, 0.6);
      // Now and then it stops flapping and glides for a moment, wings held just above level
      const glide = Math.max(0, Math.sin(s * 1.3 + b.glideAt)) ** 8;
      const flap = Math.sin(s * Math.PI * 2 * b.flapHz + b.flapAt) * (1 - glide) + 0.15 * glide;
      const shape = shapeFor(flap);
      const r = (b.size / 2) * k;
      const cos = Math.cos(bank) * r;
      const sin = Math.sin(bank) * r;

      if (b.streak) {
        // Two faint copies where it just was
        for (const [back, a] of [
          [0.035, 0.12],
          [0.018, 0.22],
        ]) {
          const [px, py] = b.at(Math.max(0, t - back));
          ctx.globalAlpha = a;
          ctx.fillStyle = b.fill;
          ctx.setTransform(cos, sin, -sin, cos, px * k, (py + roll(px) * 1.5) * k);
          ctx.fill(shape);
        }
      }
      ctx.globalAlpha = b.alpha;
      if (b.rim) {
        // Light catching its top edge: the same shape a hair higher in violet, under the black one
        ctx.fillStyle = b.rim;
        ctx.setTransform(cos, sin, -sin, cos, (x + 0.06 * (b.size / 2) * Math.sin(bank)) * k, (y - 0.06 * (b.size / 2) * Math.cos(bank)) * k);
        ctx.fill(shape);
      }
      ctx.fillStyle = b.fill;
      ctx.setTransform(cos, sin, -sin, cos, x * k, y * k);
      ctx.fill(shape);
    }
    ctx.globalAlpha = 1;
    return true;
  };

  return {
    step,
    light,
    remove() {
      clearTimeout(unlight);
      rims.forEach((el) => el.classList.remove("bf-lit"));
      canvas.remove();
    },
  };
}

// ---------- The night ----------

type Light = [number, number, number, number];

type Night = {
  draw: (light: Light, dt: number) => void;
  // After a resize: the canvases' new sizes and the moon's new place, and a frame drawn at once
  size: () => void;
  // Fewer pixels for the sky, for a device that's falling behind (false: already as few as it goes)
  coarser: () => boolean;
  stop: () => void;
};

// One canvas and the shader that draws it, filling it with one triangle
type Pass = {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  prog: WebGLProgram | null;
  buf: WebGLBuffer | null;
  fs: string;
  loc: Map<string, WebGLUniformLocation | null>;
};

function makePass(canvas: HTMLCanvasElement, fs: string, alpha: boolean): Pass | null {
  const gl = canvas.getContext("webgl", {
    alpha,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;
  const pass: Pass = { canvas, gl, prog: null, buf: null, fs, loc: new Map() };
  try {
    setupPass(pass);
  } catch {
    return null;
  }
  return pass;
}

function setupPass(pass: Pass) {
  const { gl } = pass;
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "shader");
    return sh;
  };
  pass.loc.clear();
  const p = gl.createProgram()!;
  const parts = [compile(gl.VERTEX_SHADER, VS), compile(gl.FRAGMENT_SHADER, pass.fs)];
  for (const part of parts) gl.attachShader(p, part);
  gl.bindAttribLocation(p, 0, "p");
  gl.linkProgram(p);
  for (const part of parts) gl.deleteShader(part);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "program");
  pass.prog = p;
  pass.buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, pass.buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
}

const uniform = (pass: Pass, name: string) => {
  if (!pass.loc.has(name)) pass.loc.set(name, pass.gl.getUniformLocation(pass.prog!, name));
  return pass.loc.get(name)!;
};

// Changing a canvas's size wipes it, even to the size it already is, and it stays blank until the next frame is
// drawn, which would show as a flash. So it's only changed when the size really changes, and every caller draws
// straight after, before the browser shows anything (as ArcaneSky.tsx learned in #304).
function resizeCanvas(canvas: HTMLCanvasElement, w: number, h: number) {
  w = Math.max(16, Math.round(w));
  h = Math.max(16, Math.round(h));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

function dropPass(pass: Pass | null) {
  if (!pass) return;
  if (pass.prog) pass.gl.deleteProgram(pass.prog);
  pass.gl.deleteBuffer(pass.buf);
  pass.prog = null;
}

// The moonlit night: the sky on one canvas behind the page, and the moon's disc on a small one over its place in
// the sky, drawn at the screen's full sharpness. Null without WebGL (the still background shows instead). Without a
// second canvas for the moon, the sky draws the moon itself, a little softer.
function startNight(skyCanvas: HTMLCanvasElement, moonCanvas: HTMLCanvasElement, getMoon: () => Moon): Night | null {
  const sky = makePass(skyCanvas, FS, false);
  if (!sky) return null;
  let moonPass = makePass(moonCanvas, MOON_FS, true);
  if (!moonPass) moonCanvas.remove();

  let quality = 1;
  let t = 0;
  let shown = false;
  let lastLight: Light = [0, 0, 1, 0];
  // Where the moon's canvas sits, CSS pixels: left, top, width, height
  let box: [number, number, number, number] = [0, 0, 1, 1];
  // The column the night is held dark in: where it's drawn now, gliding toward where the page is (goal), so moving
  // to a page of another width never makes the margins jump
  let goal = measureColumn();
  let column = goal;

  function size() {
    const cw = skyCanvas.clientWidth || window.innerWidth;
    const ch = skyCanvas.clientHeight || window.innerHeight;
    const scale = Math.min(window.devicePixelRatio || 1, Math.sqrt((BUDGET * quality * quality) / (cw * ch)));
    resizeCanvas(skyCanvas, cw * scale, ch * scale);
    if (moonPass) {
      // A little bigger than the disc, so its soft edge isn't cut. Never more than twice the CSS pixels.
      const moon = getMoon();
      const side = moon.r * 2 + 4;
      box = [moon.x - side / 2, moon.y - side / 2, side, side];
      Object.assign(moonCanvas.style, { left: `${box[0]}px`, top: `${box[1]}px`, width: `${side}px`, height: `${side}px` });
      const k = Math.min(window.devicePixelRatio || 1, 2);
      resizeCanvas(moonCanvas, side * k, side * k);
    }
  }

  // The uniforms both passes share
  function common(pass: Pass, cw: number, ch: number, moon: Moon, light: Light, left: number, right: number) {
    const { gl } = pass;
    gl.useProgram(pass.prog);
    gl.viewport(0, 0, pass.canvas.width, pass.canvas.height);
    gl.uniform2f(uniform(pass, "uRes"), pass.canvas.width, pass.canvas.height);
    gl.uniform2f(uniform(pass, "uCss"), cw, ch);
    gl.uniform1f(uniform(pass, "uT"), t);
    gl.uniform2f(uniform(pass, "uCol"), left, right);
    gl.uniform1f(uniform(pass, "uCeil"), CEIL);
    gl.uniform1f(uniform(pass, "uHot"), 1);
    gl.uniform3f(uniform(pass, "uMoon"), moon.x, moon.y, moon.r);
    // The moon shines at full strength only with all of it clear of the column (and the page isn't on its left)
    gl.uniform1f(uniform(pass, "uMoonHot"), column && left < moon.x - moon.r ? smooth(0, 70, moon.x - moon.r - right) : 0);
    gl.uniform4f(uniform(pass, "uLight"), ...light);
  }

  function draw(light: Light, dt: number) {
    if (!sky!.prog) return;
    lastLight = light;
    t += dt;
    // Move the column toward the page's, over about half a second
    if (goal && column && dt > 0) {
      const k = Math.min(1, dt * 6);
      column = [column[0] + (goal[0] - column[0]) * k, column[1] + (goal[1] - column[1]) * k];
    } else column = goal;
    const cw = skyCanvas.clientWidth || window.innerWidth;
    const ch = skyCanvas.clientHeight || window.innerHeight;
    const moon = getMoon();
    // No column found: one that covers everything, so the night is held dark everywhere
    const [left, right] = column ?? [-1e4, 1e4];
    const sharpMoon = !!moonPass?.prog;

    common(sky!, cw, ch, moon, light, left, right);
    sky!.gl.uniform1f(uniform(sky!, "uMoonSurface"), sharpMoon ? 0 : 1);
    sky!.gl.drawArrays(sky!.gl.TRIANGLES, 0, 3);
    if (sharpMoon) {
      common(moonPass!, cw, ch, moon, light, left, right);
      moonPass!.gl.uniform4f(uniform(moonPass!, "uBox"), ...box);
      moonPass!.gl.clearColor(0, 0, 0, 0);
      moonPass!.gl.clear(moonPass!.gl.COLOR_BUFFER_BIT);
      moonPass!.gl.drawArrays(moonPass!.gl.TRIANGLES, 0, 3);
    }
    // The canvases fade in once there's a picture on them, so they never flash a blank frame first
    if (!shown) {
      shown = true;
      skyCanvas.style.opacity = "1";
      moonCanvas.style.opacity = "1";
    }
  }

  // The column changes with the page (Manage account is narrower than the calendar); checking now and then is
  // cheaper than watching every page for changes
  const remeasure = window.setInterval(() => {
    if (document.visibilityState !== "visible" || !sky.prog) return;
    goal = measureColumn();
  }, 1500);

  // A lost context (the graphics card was reset) comes back on its own: set it up again and redraw
  const lost = (pass: Pass) => (e: Event) => {
    e.preventDefault();
    pass.prog = null;
  };
  const restored = (pass: Pass) => () => {
    try {
      setupPass(pass);
      size();
      draw(lastLight, 0);
    } catch {
      // Still broken: for the sky, the still background behind it shows; for the moon, the sky draws it
      if (pass === moonPass) moonPass = null;
    }
  };
  const listeners: [Pass, (e: Event) => void, () => void][] = [sky, moonPass]
    .filter((p): p is Pass => !!p)
    .map((p) => [p, lost(p), restored(p)]);
  for (const [p, onLost, onRestored] of listeners) {
    p.canvas.addEventListener("webglcontextlost", onLost);
    p.canvas.addEventListener("webglcontextrestored", onRestored);
  }

  size();

  return {
    draw,
    size() {
      size();
      // A resized window: jump straight to the new column, since everything else moved at once too
      column = goal = measureColumn();
      draw(lastLight, 0);
    },
    coarser() {
      if (quality <= MIN_QUALITY) return false;
      quality = Math.max(MIN_QUALITY, quality * 0.8);
      size();
      draw(lastLight, 0);
      return true;
    },
    stop() {
      window.clearInterval(remeasure);
      for (const [p, onLost, onRestored] of listeners) {
        p.canvas.removeEventListener("webglcontextlost", onLost);
        p.canvas.removeEventListener("webglcontextrestored", onRestored);
      }
      // Give the graphics memory back now (not by losing the context: a quick remount would find it dead)
      dropPass(sky);
      dropPass(moonPass);
    },
  };
}

// ---------- Running it all ----------

function start(sky: HTMLElement, canvas: HTMLCanvasElement, moonCanvas: HTMLCanvasElement) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let moon = placeMoon(sky.clientWidth || window.innerWidth, sky.clientHeight || window.innerHeight);
  const night = startNight(canvas, moonCanvas, () => moon);
  const dark: Light = [0, 0, 1, 0];

  let flight: Flight | null = null;
  let lastFlockEnd = 0;
  let timer = 0;
  let raf = 0;
  let lastSky = 0;
  let late = 0;
  let counted = 0;
  let dead = false;

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    // The bats every frame while a flock flies
    if (flight && !flight.step(now)) {
      flight.remove();
      flight = null;
      lastFlockEnd = now;
      later();
    }
    // The night at its own, slower pace
    if (!night || now - lastSky < 1000 / FPS - 3) {
      if (!night && !flight) pause();
      return;
    }
    const gap = lastSky ? now - lastSky : 0;
    lastSky = now;
    night.draw(flight ? flight.light(now) : dark, gap ? Math.min(0.1, gap / 1000) : 1 / FPS);
    // The device has been struggling: draw fewer pixels, resizing before the next frame is drawn
    if (gap) {
      counted++;
      if (gap > (1000 / FPS) * 1.6) late++;
      if (counted === 45) {
        if (late > 22) night.coarser();
        late = counted = 0;
      }
    }
  };

  function run() {
    if (dead || raf || still.matches || document.visibilityState !== "visible") return;
    lastSky = 0;
    raf = requestAnimationFrame(frame);
  }

  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  const fly = (from?: number) => {
    if (flight || dead || still.matches || document.visibilityState !== "visible") return;
    clearTimeout(timer);
    flight = launch(sky, moon, from);
    run();
  };
  const next = (ms: number) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => fly(), ms);
  };
  const later = () => next(rand(...BETWEEN_MS));

  // A big tick sends a flock up from below it
  const onBurst = (e: Event) => {
    if (flight || performance.now() - lastFlockEnd < TICK_GAP_MS) return;
    fly((e as CustomEvent<BurstDetail>).detail.x);
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      run();
      if (!flight) later();
    } else {
      pause();
      clearTimeout(timer);
    }
  };
  const onMotion = () => {
    if (still.matches) {
      pause();
      clearTimeout(timer);
      flight?.remove();
      flight = null;
      night?.draw(dark, 0);
    } else {
      run();
      later();
    }
  };
  let resizeQueued = 0;
  const resizes = new ResizeObserver(() => {
    cancelAnimationFrame(resizeQueued);
    resizeQueued = requestAnimationFrame(() => {
      moon = placeMoon(sky.clientWidth || window.innerWidth, sky.clientHeight || window.innerHeight);
      night?.size();
    });
  });

  // The first picture straight away (under Reduce motion it's the only one), then it all starts moving
  night?.draw(dark, 0);
  run();
  next(FIRST_MS);
  window.addEventListener(BURST_EVENT, onBurst);
  document.addEventListener("visibilitychange", onVisibility);
  still.addEventListener("change", onMotion);
  resizes.observe(sky);

  return () => {
    dead = true;
    pause();
    clearTimeout(timer);
    cancelAnimationFrame(resizeQueued);
    flight?.remove();
    flight = null;
    window.removeEventListener(BURST_EVENT, onBurst);
    document.removeEventListener("visibilitychange", onVisibility);
    still.removeEventListener("change", onMotion);
    resizes.disconnect();
    night?.stop();
  };
}

export default function BatFlockSky() {
  const sky = useRef<HTMLDivElement>(null);
  const night = useRef<HTMLCanvasElement>(null);
  const moon = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!sky.current || !night.current || !moon.current) return;
    return start(sky.current, night.current, moon.current);
  }, []);

  return (
    <div ref={sky} className="batflock-sky" aria-hidden="true">
      <canvas ref={night} className="bf-night" />
      <canvas ref={moon} className="bf-moon" />
    </div>
  );
}
