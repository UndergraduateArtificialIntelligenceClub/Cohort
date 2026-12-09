import { useEffect } from "react";

// The Bat Flock theme's flock (lib/shop.ts, public/skins/batflock.css). Loaded only while Bat Flock is on
// (BatFlock.tsx), so nobody else downloads it.
//
// Soon after the theme goes on, and then every 30 to 60 seconds, a flock flies across behind the page. Violet light
// washes in from the side it comes from (or up from the bottom, when the bats rise out of it), the nav's rim lights
// up, 28 to 64 bats pour through, and it all fades back to black. The bats are drawn in depth: far ones small, slow
// and hazy, near ones big, fast, black, with violet light on their top edge. Each flaps at its own rate, glides now
// and then, banks into its turns, and the whole flock rolls like a wave. Sometimes one shoots past close up.
//
// It's the second theme that moves outside a .looks-live area (Stardust is the first), so it costs nothing between
// flocks: no timer but the one waiting for the next flock, and the canvas and the light are only on the page while
// a flock flies (about 4 seconds). During one, the light only changes opacity and position (the graphics card does
// that without repainting), and the bats are a few dozen filled shapes on one canvas, kept to about 2 million pixels
// so even a big screen stays cheap. A hidden tab never starts one, and Reduce motion turns the flock off.

// When flocks come: soon after the theme goes on (so trying it in the shop shows it), then every 30 to 60 seconds
const FIRST_MS = 1500;
const BETWEEN_MS: [number, number] = [30_000, 60_000];
// How long the light takes to fade after the last bat has gone
const TAIL_MS = 700;
// The canvas's most pixels: past this it's drawn a little softer instead of costing more
const MAX_PIXELS = 2_200_000;
// The most the light may add at its peak (its alpha). Over the static glow, this keeps --ink-3 at 4.5:1 on the
// brightest the page gets (public/skins/batflock.css); the light from the bottom sits on that glow, so it's lower.
const SIDE_LIGHT = 0.32;
const RISE_LIGHT = 0.17;

type Pt = [number, number];
type Way = "left" | "right" | "rise";

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
// A rough bell curve from -1 to 1, so most bats stay near the middle of the flock
const bell = () => (Math.random() + Math.random() + Math.random()) / 1.5 - 1;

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

type Flock = { way: Way; bats: Bat[]; seconds: number; light: string };

// Far bats take on the light's violet, near ones are black
const FAR: [number, number, number] = [42, 23, 72];
const NEAR: [number, number, number] = [5, 2, 9];
const shade = (z: number) => {
  const t = clamp(z, 0, 1);
  return `rgb(${FAR.map((f, i) => Math.round(lerp(f, NEAR[i], t))).join(",")})`;
};

function makeFlock(w: number, h: number): Flock {
  const roll = Math.random();
  const way: Way = roll < 0.38 ? "left" : roll < 0.76 ? "right" : "rise";
  // Smaller bats, and fewer, on a phone
  const scale = 0.6 + 0.4 * Math.min(1, w / 900);
  const count = clamp(Math.round((w * h) / 15000), 28, 64);
  const band = h * rand(0.3, 0.62);
  // How much a crossing flock climbs (or sinks) from one side to the other
  const climb = rand(-0.2, 0.1) * h;
  const margin = 80 * scale;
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
      // Pouring up out of the bottom of the screen and fanning out, like bats leaving a cave at dusk
      const x0 = w * 0.5 + bell() * w * 0.2;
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
  const light =
    way === "rise"
      ? `radial-gradient(ellipse 80% 70% at 50% 108%, rgba(157, 92, 255, ${RISE_LIGHT}), rgba(124, 58, 237, ${(RISE_LIGHT * 0.4).toFixed(3)}) 45%, transparent 72%)`
      : `radial-gradient(ellipse 70% 75% at ${way === "left" ? "12%" : "88%"} ${((band / h) * 100).toFixed(1)}%, rgba(157, 92, 255, ${SIDE_LIGHT}), rgba(124, 58, 237, ${(SIDE_LIGHT * 0.4).toFixed(3)}) 42%, transparent 72%)`;
  return { way, bats, seconds, light };
}

// ---------- Flying one ----------

// Puts a flock on the page and flies it. Calls done when it's gone; the function it returns takes it away early.
function fly(sky: HTMLElement, done: () => void): () => void {
  const box = sky.getBoundingClientRect();
  const w = box.width;
  const h = box.height;
  const flock = makeFlock(w, h);

  const light = document.createElement("i");
  light.className = "bf-light";
  light.style.background = flock.light;
  const canvas = document.createElement("canvas");
  const k = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  sky.append(light, canvas);
  const ctx = canvas.getContext("2d");

  // The light swells in, holds while the bats pass and fades after the last one, drifting the way they fly
  const total = flock.seconds * 1000 + TAIL_MS;
  const drift = flock.way === "left" ? "8vw" : flock.way === "right" ? "-8vw" : "0";
  const lightFade = light.animate(
    [
      { opacity: 0, transform: "translate3d(0, 0, 0)" },
      { opacity: 1, offset: 0.12 },
      { opacity: 0.9, offset: 0.55 },
      { opacity: 0, transform: `translate3d(${drift}, ${flock.way === "rise" ? "-4vh" : "0"}, 0)` },
    ],
    { duration: total, easing: "linear", fill: "forwards" },
  );

  // The nav's rim lights up as they arrive (public/skins/batflock.css)
  const rims = [...document.querySelectorAll<HTMLElement>(".nav, .bottom-tabs")];
  rims.forEach((el) => el.classList.add("bf-lit"));
  const unlight = window.setTimeout(() => rims.forEach((el) => el.classList.remove("bf-lit")), 1200);

  let frame = 0;
  let tail = 0;
  let over = false;
  const begin = performance.now();

  const draw = (now: number) => {
    const s = (now - begin) / 1000;
    if (!ctx) return finish();
    if (s > flock.seconds) {
      // The last bat has gone: clear once and let the light finish fading, with nothing drawn meanwhile
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      tail = window.setTimeout(finish, Math.max(0, total - s * 1000));
      return;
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
    frame = requestAnimationFrame(draw);
  };

  function finish() {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    clearTimeout(tail);
    clearTimeout(unlight);
    rims.forEach((el) => el.classList.remove("bf-lit"));
    lightFade.cancel();
    light.remove();
    canvas.remove();
    done();
  }

  frame = requestAnimationFrame(draw);
  return () => {
    // Taken away early (the theme came off): no next flock
    done = () => {};
    finish();
  };
}

export default function BatFlockSky() {
  useEffect(() => {
    const sky = document.querySelector<HTMLElement>(".batflock-sky");
    if (!sky) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer = 0;
    let stop: (() => void) | null = null;

    const next = (ms: number) => {
      clearTimeout(timer);
      timer = window.setTimeout(go, ms);
    };
    const go = () => {
      // A hidden tab waits until it's back (below); Reduce motion never flies one
      if (stop || still.matches || document.visibilityState !== "visible") return;
      stop = fly(sky, () => {
        stop = null;
        later();
      });
    };
    const later = () => next(rand(...BETWEEN_MS));

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (!stop) later();
      } else clearTimeout(timer);
    };
    const onMotion = () => {
      if (still.matches) {
        clearTimeout(timer);
        stop?.();
        stop = null;
      } else later();
    };

    next(FIRST_MS);
    document.addEventListener("visibilitychange", onVisibility);
    still.addEventListener("change", onMotion);
    return () => {
      clearTimeout(timer);
      stop?.();
      document.removeEventListener("visibilitychange", onVisibility);
      still.removeEventListener("change", onMotion);
    };
  }, []);

  return <div className="batflock-sky" aria-hidden="true" />;
}
