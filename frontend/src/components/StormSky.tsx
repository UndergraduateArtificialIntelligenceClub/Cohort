import { useEffect, useRef } from "react";
import { BURST_EVENT, type BurstDetail } from "../lib/confetti";

// The Storm theme's lightning (lib/shop.ts, public/skins/storm.css). Loaded only while Storm is on (StormWeather.tsx),
// so nobody else downloads it.
//
// Every 6 to 15 seconds lightning strikes somewhere over the page: a new bolt each time, forking as it falls, with the
// clouds behind it lighting up from inside (a lit copy of the sky, storm-lit-*.webp, faded in over the dark one) and
// the nav's rim flaring. Now and then it's sheet lightning instead, the clouds flickering with no bolt. A big tick
// (the confetti, lib/confetti.ts) calls a bolt down onto the checkmark.
//
// Like Stardust's glitter it moves outside a .looks-live area, so it's built to cost almost nothing: a bolt is drawn
// once onto a canvas, and the strike only animates the opacity of that canvas and the lit clouds, which the graphics
// card does without repainting the page. Between strikes nothing runs. A strike flickers at most three times in a
// second and the sky's flash stays dim, inside the safe limits for flashing (WCAG 2.3.1). Reduce motion keeps the sky
// still, with no lightning at all, and a hidden tab skips its strikes.

type Pt = [number, number];
type Fork = { pts: Pt[]; width: number; alpha: number };

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// A jagged line from a to b: split every segment at its middle and push the middle sideways, less each time
function jagged(a: Pt, b: Pt, rough: number, depth: number): Pt[] {
  let pts: Pt[] = [a, b];
  let push = Math.hypot(b[0] - a[0], b[1] - a[1]) * rough;
  for (let d = 0; d < depth; d++) {
    const next: Pt[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const o = rand(-1, 1) * push;
      next.push([(x1 + x2) / 2 - ((y2 - y1) / len) * o, (y1 + y2) / 2 + ((x2 - x1) / len) * o], pts[i + 1]);
    }
    pts = next;
    push *= 0.5;
  }
  return pts;
}

// The main channel and its forks, some forking again, each thinner and fainter than what it left
function bolt(from: Pt, to: Pt): Fork[] {
  const main = jagged(from, to, 0.2, 7);
  const forks: Fork[] = [{ pts: main, width: 1, alpha: 1 }];
  const fork = (parent: Pt[], width: number, alpha: number, reach: number) => {
    const i = Math.floor(parent.length * rand(0.08, 0.7));
    const start = parent[i];
    const ahead = parent[Math.min(i + 6, parent.length - 1)];
    const angle = Math.atan2(ahead[1] - start[1], ahead[0] - start[0]) + (Math.random() < 0.5 ? -1 : 1) * rand(0.3, 0.9);
    const len = reach * rand(0.18, 0.4);
    const pts = jagged(start, [start[0] + Math.cos(angle) * len, start[1] + Math.sin(angle) * len], 0.24, 5);
    forks.push({ pts, width, alpha });
    return pts;
  };
  const reach = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const count = 3 + Math.floor(Math.random() * 4);
  for (let k = 0; k < count; k++) {
    const pts = fork(main, 0.55, 0.75, reach);
    if (Math.random() < 0.55) fork(pts, 0.32, 0.5, reach * 0.5);
  }
  return forks;
}

// Fresh canvas pixels at the size it's shown, at most twice the screen's pixels so a big screen stays quick
function fit(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

// A soft round glow, added onto what's there (the light in the cloud where a bolt starts, or where it lands)
function glow(ctx: CanvasRenderingContext2D, at: Pt, radius: number, color: string, strength: number) {
  const g = ctx.createRadialGradient(at[0], at[1], 0, at[0], at[1], radius);
  g.addColorStop(0, `rgba(${color}, ${strength})`);
  g.addColorStop(0.35, `rgba(${color}, ${strength * 0.35})`);
  g.addColorStop(1, `rgba(${color}, 0)`);
  ctx.fillStyle = g;
  ctx.fillRect(at[0] - radius, at[1] - radius, radius * 2, radius * 2);
}

// Wide faint cyan, then narrower and brighter, then a white-hot core: the glow of the air around the channel
const PASSES: [number, string, number][] = [
  [16, "40, 190, 230", 0.07],
  [7, "100, 220, 245", 0.18],
  [3.2, "175, 242, 255", 0.55],
  [1.3, "255, 255, 255", 1],
];

// scale: thicker on bigger screens, so a bolt across a computer screen looks as heavy as one across a phone
function drawBolt(ctx: CanvasRenderingContext2D, forks: Fork[], scale: number) {
  ctx.globalCompositeOperation = "lighter";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const [width, color, alpha] of PASSES) {
    for (const f of forks) {
      ctx.lineWidth = Math.max(0.6, width * f.width * scale);
      ctx.strokeStyle = `rgba(${color}, ${alpha * f.alpha})`;
      ctx.beginPath();
      ctx.moveTo(f.pts[0][0], f.pts[0][1]);
      for (let i = 1; i < f.pts.length; i++) ctx.lineTo(f.pts[i][0], f.pts[i][1]);
      ctx.stroke();
    }
  }
}

// The flicker of a real strike: a flash, a dip, the return stroke, a last fainter one, then a slow fade. Three peaks
// in just over a second, so never more than three flashes in any second.
const FLICKER: Keyframe[] = [
  { opacity: 0, offset: 0 },
  { opacity: 1, offset: 0.03 },
  { opacity: 0.12, offset: 0.1 },
  { opacity: 0.95, offset: 0.16 },
  { opacity: 0.18, offset: 0.3 },
  { opacity: 0.6, offset: 0.38 },
  { opacity: 0, offset: 1 },
];
// The clouds light up twice (the flash and the return stroke) and stay dim enough that the change in brightness is
// below the flashing limit's threshold over most of the screen
const SKY: Keyframe[] = [
  { opacity: 0, offset: 0 },
  { opacity: 0.55, offset: 0.03 },
  { opacity: 0.14, offset: 0.1 },
  { opacity: 0.42, offset: 0.16 },
  { opacity: 0.1, offset: 0.4 },
  { opacity: 0, offset: 1 },
];
const RIM: Keyframe[] = [
  { opacity: 0.4, offset: 0 },
  { opacity: 1, offset: 0.03 },
  { opacity: 0.5, offset: 0.1 },
  { opacity: 0.9, offset: 0.16 },
  { opacity: 0.4, offset: 1 },
];
const LENGTH = 1150;

const boltScale = (w: number, h: number) => Math.min(1.8, Math.max(1, Math.min(w, h) / 460));

export default function StormSky() {
  const lit = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const litEl = lit.current;
    const skyEl = sky.current;
    if (!litEl || !skyEl) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const running = new Set<Animation>();
    let overlay: HTMLCanvasElement | null = null;
    let timer = 0;

    const play = (el: Element, frames: Keyframe[], strength = 1, pseudoElement?: string) => {
      const scaled = strength === 1 ? frames : frames.map((f) => ({ ...f, opacity: Number(f.opacity) * strength }));
      try {
        const a = el.animate(scaled, { duration: LENGTH, easing: "linear", pseudoElement });
        running.add(a);
        a.onfinish = a.oncancel = () => running.delete(a);
      } catch {
        // An older browser that can't animate a ::before or ::after: the rim just doesn't flare
      }
    };

    // Everything a strike lights up besides the bolt: the clouds and the nav's rim. Weaker for sheet lightning.
    const lightUp = (strength: number) => {
      play(litEl, SKY, strength);
      for (const el of document.querySelectorAll(".nav, .bottom-tabs")) play(el, RIM, 1, "::after");
    };

    // Lightning somewhere over the page, behind everything
    const strike = () => {
      const ctx = fit(skyEl);
      if (!ctx) return;
      const w = skyEl.clientWidth;
      const h = skyEl.clientHeight;
      const x = rand(0.08, 0.92) * w;
      const sheet = Math.random() < 0.3;
      // The light inside the cloud where it starts
      glow(ctx, [x, h * rand(0.05, 0.16)], Math.max(w, h) * (sheet ? 0.3 : 0.38), "110, 220, 245", sheet ? 0.22 : 0.3);
      if (!sheet) drawBolt(ctx, bolt([x, -12], [x + rand(-0.22, 0.22) * w, h * rand(0.32, 0.78)]), boltScale(w, h));
      play(skyEl, FLICKER, sheet ? 0.8 : 1);
      lightUp(sheet ? 0.6 : 1);
    };

    // A big tick: a bolt over the page, straight onto the checkmark, landing in a burst of light
    const onBurst = (e: Event) => {
      if (still.matches) return;
      const { x, y } = (e as CustomEvent<BurstDetail>).detail;
      if (!overlay) {
        overlay = document.createElement("canvas");
        overlay.className = "storm-strike";
        overlay.setAttribute("aria-hidden", "true");
        document.body.append(overlay);
      }
      const ctx = fit(overlay);
      if (!ctx) return;
      const w = overlay.clientWidth;
      drawBolt(ctx, bolt([x + rand(-0.14, 0.14) * w, -12], [x, y]), boltScale(w, overlay.clientHeight));
      glow(ctx, [x, y], 70, "150, 235, 255", 0.75);
      glow(ctx, [x, y], 18, "255, 255, 255", 0.9);
      play(overlay, FLICKER);
      lightUp(1);
      // The next strike over the page waits, so the two never add up to more than three flashes in a second
      schedule(rand(5000, 11000));
    };

    const fire = () => {
      if (!document.hidden && !still.matches) strike();
      schedule(rand(6000, 15000));
    };
    function schedule(ms: number) {
      window.clearTimeout(timer);
      timer = window.setTimeout(fire, ms);
    }

    // The first one soon after it goes on, so trying it on in the shop shows what it does
    schedule(900);
    window.addEventListener(BURST_EVENT, onBurst);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(BURST_EVENT, onBurst);
      for (const a of running) a.cancel();
      overlay?.remove();
    };
  }, []);

  return (
    <div className="storm-sky" aria-hidden="true">
      <div className="st-lit" ref={lit} />
      <canvas ref={sky} />
    </div>
  );
}
