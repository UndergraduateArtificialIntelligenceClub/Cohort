import { useEffect, useRef } from "react";
import { BURST_EVENT, type BurstDetail } from "../lib/confetti";
import { FS, VS } from "./obsidianShaders";

// The Obsidian theme's crystal (lib/shop.ts, public/skins/obsidian.css): violet-black crystal, fractured into
// crumpled facets, lit by a studio softbox, behind the page. Loaded only while Obsidian is on (Obsidian.tsx), so nobody
// else downloads it. The picture itself is obsidianShaders.ts.
//
// Black glass shows only what it reflects, so the crystal glitters only where the light falls, and what moves is the
// light, only when you do:
// - Scrolling sweeps the softbox across the crystal: different faces and edges catch it in turn, so the glitter runs
//   across the page. When the page stops the light settles back, a little past and back again.
// - With a mouse, the light leans a little toward the pointer.
// - Ticking something on the calendar sends a glint wave out from the checkmark: the edges it passes flash one after
//   another. A big tick (the confetti's cohort:burst event) sends a bigger one, sweeps the light and flares the nav's
//   rim (.ob-lit). The nav's rim also carries a line of light that slides along it with the softbox (--light-x).
// - When it goes on, the light sweeps across the whole screen once, so trying it on in the shop shows what it does.
// So it costs nothing while you read. While it moves it's one canvas, one pass, no textures, about 0.56 million
// pixels stretched to fit and at most 30 frames a second, with fewer pixels if a device falls behind. Once it
// settles it draws one sharper frame (up to 1.6 million pixels), since the still picture is what you look at most,
// and the crystal's edges are hairlines. A hidden tab draws nothing. Reduce motion draws one still frame and never reacts.
// Without WebGL the theme's still background (body::before) shows instead.

const FPS = 30;
// Pixels drawn while moving (before quality) and for the still frame it settles on
const MOVE_BUDGET = 560_000;
const REST_BUDGET = 1_600_000;
const MIN_QUALITY = 0.4;
// Where text sits, the light is held under this relative luminance, so every text color in obsidian.css keeps
// 4.5:1 (they're checked against 0.072, which leaves a margin for the stretching between pixels and the dither)
const CEIL = 0.066;
// The spring the light rig hangs on: how hard it pulls back, and how much it damps (a little under critical, so it
// settles with one soft rock)
const PULL = 14;
const DAMP = 4.2;
// How far the light leans toward a mouse pointer at the edge of the window
const LEAN = { x: 0.35, y: 0.25 };
// How long a glint wave lasts, in seconds, and how many can run at once (uS in the shader)
const WAVE_LIFE = 3.2;
const WAVES = 4;
// The nav's rim stays lit this long after a big tick
const LIT_MS = 900;

type Wave = { x: number; y: number; age: number; strength: number };
type Sky = { stop: () => void };

// How far an element's box is from the left of the page, ignoring transforms: a page sliding in (.page-slot in
// index.css) would otherwise read as a column that's somewhere else for a moment
function leftOf(el: HTMLElement) {
  let x = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) x += e.offsetLeft;
  return x;
}

// The text column: the page, the nav and the footer's text, padded a little. The crystal is held dark inside it;
// beside it, on a wide screen, it shows at full brightness. Null: nothing found, so hold it down everywhere.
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

const bars = () => document.querySelectorAll<HTMLElement>(".nav, .bottom-tabs");

function lightNav() {
  for (const el of bars()) {
    el.classList.add("ob-lit");
    window.setTimeout(() => el.classList.remove("ob-lit"), LIT_MS);
  }
}

function start(canvas: HTMLCanvasElement): Sky | null {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  // Where the light rig has slid to and how fast it's going, and where it's pulled back to (the pointer's lean).
  // It starts far to the left, so the first thing it does is sweep across the slab.
  const tilt = still.matches ? { x: 0, y: 0 } : { x: 1.25, y: 0.8 };
  const vel = { x: 0, y: 0 };
  const rest = { x: 0, y: 0 };
  const waves: Wave[] = [];
  const W = new Float32Array(WAVES * 4);
  let t = 0;
  let quality = 1;
  let sharp = false;
  let raf = 0;
  let last = 0;
  let lastDraw = 0;
  let dead = false;
  let shown = false;
  let lightX = -1;
  let prog: WebGLProgram | null = null;
  let buf: WebGLBuffer | null = null;
  const loc = new Map<string, WebGLUniformLocation | null>();
  const u = (name: string) => {
    if (!loc.has(name)) loc.set(name, gl.getUniformLocation(prog!, name));
    return loc.get(name)!;
  };
  // The column the crystal is held dark in: where it's drawn now, gliding toward where the page is (goal), so moving
  // to a page of another width never makes the margins jump
  let goal = measureColumn();
  let column = goal;

  function compile(type: number, src: string) {
    const s = gl!.createShader(type)!;
    gl!.shaderSource(s, src);
    gl!.compileShader(s);
    if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) throw new Error(gl!.getShaderInfoLog(s) ?? "shader");
    return s;
  }

  function setup() {
    loc.clear();
    const p = gl!.createProgram()!;
    const parts = [compile(gl!.VERTEX_SHADER, VS), compile(gl!.FRAGMENT_SHADER, FS)];
    for (const part of parts) gl!.attachShader(p, part);
    gl!.bindAttribLocation(p, 0, "p");
    gl!.linkProgram(p);
    for (const part of parts) gl!.deleteShader(part);
    if (!gl!.getProgramParameter(p, gl!.LINK_STATUS)) throw new Error(gl!.getProgramInfoLog(p) ?? "program");
    prog = p;
    buf = gl!.createBuffer();
    gl!.bindBuffer(gl!.ARRAY_BUFFER, buf);
    gl!.bufferData(gl!.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl!.STATIC_DRAW);
    gl!.enableVertexAttribArray(0);
    gl!.vertexAttribPointer(0, 2, gl!.FLOAT, false, 0, 0);
    size();
  }

  // Changing a canvas's size wipes it, even to the size it already is, and it stays blank until the next frame is
  // drawn, which would show as a flash. So it's only changed when the size really changes, and every caller draws
  // straight after, before the browser shows anything (as ArcaneSky.tsx learned in #304).
  function size() {
    const cw = canvas.clientWidth || window.innerWidth;
    const ch = canvas.clientHeight || window.innerHeight;
    const budget = sharp ? REST_BUDGET : MOVE_BUDGET * quality * quality;
    const scale = Math.min(window.devicePixelRatio || 1, Math.sqrt(budget / (cw * ch)));
    const w = Math.max(64, Math.round(cw * scale));
    const h = Math.max(64, Math.round(ch * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }

  function draw() {
    if (!prog) return;
    const cw = canvas.clientWidth || window.innerWidth;
    const ch = canvas.clientHeight || window.innerHeight;
    W.fill(0);
    waves.slice(-WAVES).forEach((w, i) => W.set([w.x, w.y, w.age, w.strength], i * 4));
    gl!.useProgram(prog);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(u("uRes"), canvas.width, canvas.height);
    gl!.uniform2f(u("uCss"), cw, ch);
    gl!.uniform1f(u("uT"), t);
    // No column found: one that covers everything, so the crystal is held dark everywhere
    const [left, right] = column ?? [-1e4, 1e4];
    gl!.uniform2f(u("uCol"), left, right);
    gl!.uniform1f(u("uCeil"), CEIL);
    gl!.uniform1f(u("uHot"), 1);
    gl!.uniform2f(u("uTilt"), tilt.x, tilt.y);
    gl!.uniform4fv(u("uS[0]"), W);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    // Where the softbox crosses the top of the window, for the line of light on the nav's rim (obsidian.css): to
    // the right at rest, sliding left as the rig does. Set on the nav and tab bar themselves, so only they restyle.
    const x = Math.round(Math.min(1, Math.max(0, 0.8 - tilt.x * 0.4 - tilt.y * 0.2)) * 500) / 500;
    if (x !== lightX) {
      lightX = x;
      for (const el of bars()) el.style.setProperty("--light-x", String(x));
    }
    // The canvas fades in once there's a picture on it, so it never flashes a blank frame first
    if (!shown) {
      shown = true;
      canvas.style.opacity = "1";
    }
  }

  // Anything left to animate? Once everything has settled the loop stops until the next scroll, pointer or tick.
  const busy = () =>
    waves.length > 0 ||
    Math.abs(vel.x) + Math.abs(vel.y) > 0.004 ||
    Math.abs(tilt.x - rest.x) + Math.abs(tilt.y - rest.y) > 0.002;

  // Move the column toward the page's, over about half a second
  function glide(dt: number) {
    if (!goal || !column) {
      column = goal;
      return;
    }
    const k = Math.min(1, dt * 6);
    column = [column[0] + (goal[0] - column[0]) * k, column[1] + (goal[1] - column[1]) * k];
  }

  let late = 0;
  let counted = 0;
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (now - lastDraw < 1000 / FPS - 3) return;
    const gap = lastDraw ? now - lastDraw : 0;
    lastDraw = now;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / FPS;
    last = now;
    t += dt;
    // The spring, in two half steps so a slow frame can't overshoot
    for (let i = 0; i < 2; i++) {
      const h = dt / 2;
      vel.x += (-PULL * (tilt.x - rest.x) - DAMP * vel.x) * h;
      vel.y += (-PULL * (tilt.y - rest.y) - DAMP * vel.y) * h;
      tilt.x = Math.max(-1.4, Math.min(1.4, tilt.x + vel.x * h));
      tilt.y = Math.max(-1.4, Math.min(1.4, tilt.y + vel.y * h));
    }
    for (const w of waves) w.age += dt;
    while (waves.length && waves[0].age > WAVE_LIFE) waves.shift();
    glide(dt);
    if (!busy()) {
      // Settled: snap the last hair's breadth, and draw the still picture sharp
      tilt.x = rest.x;
      tilt.y = rest.y;
      vel.x = vel.y = 0;
      column = goal;
      pause();
      sharp = true;
      size();
      draw();
      return;
    }
    // Moving: draw at the moving size (the sharp still frame is bigger)
    if (sharp) {
      sharp = false;
      size();
    }
    draw();
    // The device has been struggling: draw fewer pixels, resizing before the next frame is drawn
    if (gap) {
      counted++;
      if (gap > (1000 / FPS) * 1.6) late++;
      if (counted === 45) {
        if (late > 22 && quality > MIN_QUALITY) {
          quality = Math.max(MIN_QUALITY, quality * 0.8);
          size();
          draw();
        }
        late = counted = 0;
      }
    }
  }

  function wake() {
    if (dead || raf || !prog || still.matches || document.visibilityState !== "visible") return;
    last = lastDraw = 0;
    raf = requestAnimationFrame(frame);
  }

  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  // Scrolling slides the light by how far the page moved. Scrolls inside a panel count too (scroll events don't
  // bubble, so they're caught on the way down), each measured against where that scroller was last time.
  const scrolled = new WeakMap<object, number>();
  const onScroll = (e: Event) => {
    if (still.matches) return;
    const el = e.target === document ? document.scrollingElement : (e.target as Element | null);
    if (!el) return;
    const top = el.scrollTop;
    const before = scrolled.get(el);
    scrolled.set(el, top);
    if (before === undefined) return;
    const dy = Math.max(-150, Math.min(150, top - before));
    vel.y -= dy * 0.022;
    vel.x += dy * 0.009;
    wake();
  };
  // A mouse leans the light toward it (touch has no pointer to follow)
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || still.matches) return;
    rest.x = (e.clientX / (window.innerWidth || 1) - 0.5) * 2 * LEAN.x;
    rest.y = (e.clientY / (window.innerHeight || 1) - 0.5) * 2 * LEAN.y;
    wake();
  };
  const onLeave = () => {
    rest.x = rest.y = 0;
    wake();
  };
  const addWave = (x: number, y: number, strength: number) => {
    if (still.matches) return;
    waves.push({ x, y, age: 0, strength });
    if (waves.length > WAVES) waves.shift();
    wake();
  };
  // A tick on a calendar row (the sidebar or the phone's agenda); the big ones also burst, below
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (target?.closest?.(".side-row .tick, .ag-row .ag-tick")) addWave(e.clientX, e.clientY, 0.6);
  };
  const onBurst = (e: Event) => {
    if (still.matches) return;
    const { x, y } = (e as CustomEvent<BurstDetail>).detail;
    addWave(x, y, 1);
    vel.x += (x / (window.innerWidth || 1) - 0.5) * 1.6;
    vel.y -= 1.2;
    lightNav();
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      if (busy()) wake();
    } else pause();
  };
  const onMotion = () => {
    pause();
    vel.x = vel.y = rest.x = rest.y = tilt.x = tilt.y = 0;
    waves.length = 0;
    sharp = true;
    size();
    draw();
    if (!still.matches) wake();
  };
  let resizeQueued = 0;
  const resizes = new ResizeObserver(() => {
    cancelAnimationFrame(resizeQueued);
    resizeQueued = requestAnimationFrame(() => {
      if (!prog) return;
      size();
      // A resized window: jump straight there, since everything else moved at once too
      column = goal = measureColumn();
      draw();
    });
  });
  // The column changes with the page (Manage account is narrower than the calendar); checking now and then is
  // cheaper than watching every page for changes
  const remeasure = window.setInterval(() => {
    if (document.visibilityState !== "visible" || !prog) return;
    const next = measureColumn();
    const moved = next?.[0] !== goal?.[0] || next?.[1] !== goal?.[1];
    goal = next;
    // Nothing animating: redraw the still frame with the new column at once
    if (moved && !raf) {
      column = goal;
      draw();
    }
  }, 1500);
  const onLost = (e: Event) => {
    e.preventDefault();
    pause();
    prog = null;
  };
  const onRestored = () => {
    try {
      setup();
      draw();
      if (busy()) wake();
    } catch {
      // Still broken: the still background behind it shows
    }
  };

  try {
    // The still frame first, sharp (under Reduce motion it's the only one); otherwise the light sweeps in from it
    sharp = still.matches;
    setup();
  } catch {
    window.clearInterval(remeasure);
    return null;
  }
  draw();
  wake();
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  document.addEventListener("pointermove", onPointer, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  document.addEventListener("click", onClick, { capture: true, passive: true });
  window.addEventListener(BURST_EVENT, onBurst);
  document.addEventListener("visibilitychange", onVisibility);
  still.addEventListener("change", onMotion);
  resizes.observe(canvas);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return {
    stop() {
      dead = true;
      pause();
      cancelAnimationFrame(resizeQueued);
      window.clearInterval(remeasure);
      document.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener(BURST_EVENT, onBurst);
      document.removeEventListener("visibilitychange", onVisibility);
      still.removeEventListener("change", onMotion);
      resizes.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      for (const el of bars()) {
        el.style.removeProperty("--light-x");
        el.classList.remove("ob-lit");
      }
      // Give the graphics memory back now (not by losing the context: a quick remount would find it dead)
      if (prog) gl.deleteProgram(prog);
      gl.deleteBuffer(buf);
      prog = null;
    },
  };
}

export default function ObsidianSky() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const sky = start(el);
    return () => sky?.stop();
  }, []);

  return <canvas ref={canvas} className="obsidian-sky" aria-hidden="true" />;
}
