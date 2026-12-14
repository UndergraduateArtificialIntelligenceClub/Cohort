import { useEffect, useRef } from "react";
import { BURST_EVENT, type BurstDetail } from "../lib/confetti";
import { FS, VS } from "./auroraShaders";

// The Aurora theme's sky (lib/shop.ts, public/skins/aurora.css): northern lights over a snowy mountain and a frozen
// lake, behind the page. Loaded only while Aurora is on (Aurora.tsx), so nobody else downloads it. The picture
// itself is auroraShaders.ts.
//
// It reacts to you and is otherwise still:
// - Scrolling sways the curtains: each scroll gives them a little energy, which runs the sky's clock, and it settles
//   over a second or two once the page stops. A page left alone is a still picture and draws nothing.
// - Ticking something done sends a wave of light along the curtains from where you ticked, and a big tick (the
//   confetti's cohort:burst event) a bigger one, with the whole sky flaring for a moment.
// So it costs nothing while you read, and while it does move it stays cheap: one canvas behind the page, one pass, at
// about half a million pixels stretched to fit, at most 30 frames a second, and fewer pixels if a device falls
// behind. Once it settles it draws one sharper still frame (up to 1.6 million pixels), since the still picture is what
// you look at most, and the rays are fine. A hidden tab draws nothing. Reduce motion draws one still frame and never
// reacts. Without WebGL, the theme's still gradient (body::before) shows instead.

const FPS = 30;
// Pixels drawn while moving (before quality) and for the still frame it settles on
const MOVE_BUDGET = 520_000;
const REST_BUDGET = 1_600_000;
const MIN_QUALITY = 0.4;
// Where text sits, the sky is held no brighter than this (relative luminance), so every text color in aurora.css
// keeps 4.5:1 (they're checked against 0.072, which leaves a margin for the stretching between pixels and the dither)
const CEIL = 0.066;
// The moment of the sky everyone starts from (each scroll moves it on from there)
const START = 40;

type Ripple = { x: number; age: number; strength: number };
type Sky = { stop: () => void };

// How far an element's box is from the left of the page, ignoring transforms: a page sliding in (.page-slot in
// index.css) would otherwise read as a column that's somewhere else for a moment
function leftOf(el: HTMLElement) {
  let x = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) x += e.offsetLeft;
  return x;
}

// The text column: the page, the nav and the footer's text, padded a little (as in ArcaneSky.tsx). The sky is held
// dark inside it; beside it, on a wide screen, it shows at full strength. Null: nothing found, so hold it everywhere.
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
  let t = START;
  // How much the sky is moving, 0 (still) to 1, and the flare from a big tick
  let energy = 0;
  let flare = 0;
  const ripples: Ripple[] = [];
  const R = new Float32Array(16);
  let quality = 1;
  // The still frame a settled sky is drawn as is bigger than the moving ones
  let sharp = true;
  // The column the sky is held dark in. It's only measured between frames, never while the sky is moving.
  let column = measureColumn();
  let raf = 0;
  let last = 0;
  let lastDraw = 0;
  let dead = false;
  let shown = false;
  let prog: WebGLProgram | null = null;
  let buf: WebGLBuffer | null = null;
  const loc = new Map<string, WebGLUniformLocation | null>();
  const u = (name: string) => {
    if (!loc.has(name)) loc.set(name, gl.getUniformLocation(prog!, name));
    return loc.get(name)!;
  };

  function compile(type: number, src: string) {
    const s = gl!.createShader(type)!;
    gl!.shaderSource(s, src);
    gl!.compileShader(s);
    if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) throw new Error(gl!.getShaderInfoLog(s) ?? "shader");
    return s;
  }

  function setup() {
    const p = gl!.createProgram()!;
    const parts = [compile(gl!.VERTEX_SHADER, VS), compile(gl!.FRAGMENT_SHADER, FS)];
    for (const part of parts) gl!.attachShader(p, part);
    gl!.bindAttribLocation(p, 0, "p");
    gl!.linkProgram(p);
    for (const part of parts) gl!.deleteShader(part);
    if (!gl!.getProgramParameter(p, gl!.LINK_STATUS)) throw new Error(gl!.getProgramInfoLog(p) ?? "program");
    prog = p;
    loc.clear();
    buf = gl!.createBuffer();
    gl!.bindBuffer(gl!.ARRAY_BUFFER, buf);
    gl!.bufferData(gl!.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl!.STATIC_DRAW);
    gl!.enableVertexAttribArray(0);
    gl!.vertexAttribPointer(0, 2, gl!.FLOAT, false, 0, 0);
    size();
  }

  // Changing a canvas's size wipes it, even to the size it already is, so it's only changed when the size really
  // changes, and every caller draws straight after, before the browser shows anything (#304)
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
    gl!.useProgram(prog);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    R.fill(0);
    ripples.slice(0, 4).forEach((r, i) => R.set([r.x, r.age, r.strength, 0], i * 4));
    gl!.uniform2f(u("uRes"), canvas.width, canvas.height);
    gl!.uniform2f(u("uCss"), canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
    gl!.uniform1f(u("uT"), t);
    gl!.uniform1f(u("uF"), flare);
    // No column found: one that covers everything, so the sky is held dark everywhere
    const [left, right] = column ?? [-1e4, 1e4];
    gl!.uniform2f(u("uCol"), left, right);
    gl!.uniform1f(u("uCeil"), CEIL);
    gl!.uniform1f(u("uHot"), 1);
    gl!.uniform4fv(u("uR[0]"), R);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    // The canvas fades in once there's a picture on it, so it never flashes black first
    if (!shown) {
      shown = true;
      canvas.style.opacity = "1";
    }
  }

  // Anything left to animate? Once everything has settled the loop stops until the next scroll or tick.
  const busy = () => energy > 0.002 || flare > 0.002 || ripples.length > 0;

  let late = 0;
  let counted = 0;
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (now - lastDraw < 1000 / FPS - 3) return;
    const gap = lastDraw ? now - lastDraw : 0;
    lastDraw = now;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    // The sky's clock runs only as fast as there's energy to run it
    t += dt * energy * 1.4;
    energy *= Math.exp(-dt / 0.8);
    flare *= Math.exp(-dt / 0.6);
    for (const r of ripples) r.age += dt;
    while (ripples.length && ripples[0].age > 3.2) ripples.shift();
    if (!busy()) {
      // Settled: draw the still picture sharp, and stop
      pause();
      sharp = true;
      size();
      draw();
      return;
    }
    // Moving: draw at the moving size
    if (sharp) {
      sharp = false;
      size();
    }
    draw();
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

  const onScroll = () => {
    energy = Math.min(1, energy + 0.12);
    wake();
  };
  const addRipple = (clientX: number, strength: number) => {
    ripples.push({ x: clientX / (window.innerWidth || 1), age: 0, strength });
    if (ripples.length > 4) ripples.shift();
    energy = Math.min(1, energy + 0.35);
    wake();
  };
  // A tick on a calendar row (the sidebar or the phone's agenda); the big ones also burst, below
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (target?.closest?.(".side-row .tick, .ag-row .ag-tick")) addRipple(e.clientX, 0.6);
  };
  const onBurst = (e: Event) => {
    const { x } = (e as CustomEvent<BurstDetail>).detail;
    addRipple(x, 1.2);
    flare = 1;
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      if (busy()) wake();
    } else pause();
  };
  const onMotion = () => {
    pause();
    energy = flare = 0;
    ripples.length = 0;
    sharp = true;
    size();
    draw();
  };
  let resizeQueued = 0;
  const resizes = new ResizeObserver(() => {
    cancelAnimationFrame(resizeQueued);
    resizeQueued = requestAnimationFrame(() => {
      if (!prog) return;
      size();
      column = measureColumn();
      draw();
    });
  });
  // The column changes with the page (Manage account is narrower than the calendar); checking now and then is
  // cheaper than watching every page for changes. A still sky is redrawn at once with the new column.
  const remeasure = window.setInterval(() => {
    if (document.visibilityState !== "visible" || !prog) return;
    const next = measureColumn();
    if (next?.[0] === column?.[0] && next?.[1] === column?.[1]) return;
    column = next;
    if (!raf) draw();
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
    } catch {
      // Still broken: the still gradient behind it shows
    }
  };

  try {
    setup();
  } catch {
    window.clearInterval(remeasure);
    return null;
  }
  draw();
  // Scrolls anywhere on the page, including inside a scrolling panel (scroll events don't bubble, so capture them)
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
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
      document.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener(BURST_EVENT, onBurst);
      document.removeEventListener("visibilitychange", onVisibility);
      still.removeEventListener("change", onMotion);
      resizes.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      // Give the graphics memory back now, without losing the context (a quick remount would find it dead)
      if (prog) gl.deleteProgram(prog);
      gl.deleteBuffer(buf);
      prog = null;
    },
  };
}

export default function AuroraSky() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const sky = start(el);
    return () => sky?.stop();
  }, []);

  return <canvas ref={canvas} className="aurora-sky" aria-hidden="true" />;
}
