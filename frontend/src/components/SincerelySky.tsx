import { useEffect, useRef } from "react";
import { BURST_EVENT, type BurstDetail } from "../lib/confetti";
import { FS, VS } from "./sincerelyShaders";

// The Sincerely theme's water (lib/shop.ts, public/skins/sincerely.css): clear, shallow water on a bright day, seen
// from above and painted like an anime background, behind the page. Loaded only while Sincerely is on
// (Sincerely.tsx), so nobody else downloads it. The picture itself is sincerelyShaders.ts.
//
// Water that stood still would look like a photo of water, so it moves all the time, gently: the sun's net of light
// shimmers on the pebbles, the clouds lying on the water drift, petals float by. And it answers you:
// - Ticking something on the calendar sends rings out from the checkmark, bending everything they pass. A big tick
//   (the confetti's cohort:burst event) sends a bigger one.
// - Scrolling pushes the water along a little under the page, the bed more than the sky on it, so it has depth.
//
// It's built to stay cheap, like First Love's sea:
// - One canvas behind the page, one pass, no textures. The page scrolls over it without repainting it, and drawing
//   it never repaints the page.
// - About 0.56 million pixels whatever the screen, stretched to fit, and at most 30 frames a second.
// - If a device still can't keep up (frames arriving late), it draws fewer pixels, then fewer frames.
// - A hidden tab draws nothing. Reduce motion draws one still, sharper frame and never reacts.
// - The theme turns the frosted-glass blur off (sincerely.css), which would have to be redone every frame over it.
// Without WebGL the theme's still background (body::before) shows instead.

const FPS = 30;
// Pixels drawn while moving (before quality), and for the one still frame under Reduce motion
const MOVE_BUDGET = 560_000;
const REST_BUDGET = 1_600_000;
const MIN_QUALITY = 0.4;
// Where text sits, the water is held no darker than this relative luminance, so every text color in sincerely.css
// keeps 4.5:1 (they're checked against 0.44, which leaves a margin for the stretching between pixels and the dither)
const FLOOR = 0.46;
// The shader's clock wraps every hour, so its numbers never get too big to be exact. Every speed in the shader is a
// whole number of turns (or tiles) an hour, so nothing jumps when it does.
const WRAP = 3600;
// How fast the clouds on the water drift, in the shader's units (450 CSS pixels) a second
const DRIFT = { x: 0.0042, y: 0.0013 };
// How much of a scroll the water follows (the page moves 1)
const FOLLOW = 0.07;
// How long a tick's rings last, in seconds, and how many can run at once (uS in the shader)
const RING_LIFE = 3.6;
const RINGS = 4;

type Ring = { x: number; y: number; age: number; strength: number };
type Sky = { stop: () => void };

// How far an element's box is from the left of the page, ignoring transforms: a page sliding in (.page-slot in
// index.css) would otherwise read as a column that's somewhere else for a moment
function leftOf(el: HTMLElement) {
  let x = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) x += e.offsetLeft;
  return x;
}

// The text column: the page, the nav and the footer's text, padded a little. The water is held light inside it;
// beside it, on a wide screen, it shows as painted, sapphire pools and all. Null: nothing found, so hold it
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
  const rings: Ring[] = [];
  const R = new Float32Array(RINGS * 4);
  // Where the clouds have drifted to, and where scrolling has pushed the water (it glides to `pushed`)
  const drift = { x: 0, y: 0 };
  const flow = { x: 0, y: 0 };
  let pushed = 0;
  let t = 40;
  let quality = 1;
  let fps = FPS;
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
  // The column the water is held light in: where it's drawn now, gliding toward where the page is (goal), so moving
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
    const budget = still.matches ? REST_BUDGET : MOVE_BUDGET * quality * quality;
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
    R.fill(0);
    rings.slice(-RINGS).forEach((r, i) => R.set([r.x, r.y, r.age, r.strength], i * 4));
    gl!.useProgram(prog);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(u("uRes"), canvas.width, canvas.height);
    gl!.uniform2f(u("uCss"), cw, ch);
    gl!.uniform1f(u("uT"), t);
    // No column found: one that covers everything, so the water is held light everywhere
    const [left, right] = column ?? [-1e4, 1e4];
    gl!.uniform2f(u("uCol"), left, right);
    gl!.uniform1f(u("uFloor"), FLOOR);
    gl!.uniform1f(u("uHold"), 1);
    // On a phone everything is drawn a little smaller, so a screen that narrow still holds a whole cloud
    gl!.uniform1f(u("uZoom"), Math.min(1, Math.max(0.74, cw / 1100)));
    gl!.uniform2f(u("uDrift"), drift.x, drift.y);
    gl!.uniform2f(u("uFlow"), flow.x, flow.y);
    gl!.uniform4fv(u("uS[0]"), R);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    // The canvas fades in once there's a picture on it, so it never flashes a blank frame first
    if (!shown) {
      shown = true;
      canvas.style.opacity = "1";
    }
  }

  // Move the column toward the page's, over about half a second
  function glide(dt: number) {
    if (!goal || !column) {
      column = goal;
      return;
    }
    const k = Math.min(1, dt * 6);
    column = [column[0] + (goal[0] - column[0]) * k, column[1] + (goal[1] - column[1]) * k];
  }

  // Frames that arrived late, out of the last 60 drawn: if most were, the device is struggling
  let late = 0;
  let counted = 0;
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (now - lastDraw < 1000 / fps - 3) return;
    const gap = lastDraw ? now - lastDraw : 0;
    lastDraw = now;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / FPS;
    last = now;
    t = (t + dt) % WRAP;
    drift.x += DRIFT.x * dt;
    drift.y += DRIFT.y * dt;
    flow.y += (pushed - flow.y) * Math.min(1, dt * 5);
    for (const r of rings) r.age += dt;
    while (rings.length && rings[0].age > RING_LIFE) rings.shift();
    glide(dt);
    draw();
    if (gap) {
      counted++;
      if (gap > (1000 / fps) * 1.6) late++;
      if (counted === 60) {
        if (late > 30) {
          if (quality > MIN_QUALITY) {
            quality = Math.max(MIN_QUALITY, quality * 0.8);
            size();
            draw();
          } else if (fps > 20) fps = 20;
        }
        late = counted = 0;
      }
    }
  }

  function run() {
    if (dead || raf || !prog) return;
    if (still.matches || document.visibilityState !== "visible") return;
    last = lastDraw = 0;
    raf = requestAnimationFrame(frame);
  }

  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  // Scrolling pushes the water by a little of how far the page moved. Scrolls inside a panel count too (scroll
  // events don't bubble, so they're caught on the way down), each measured against where that scroller was last time.
  const scrolled = new WeakMap<object, number>();
  const onScroll = (e: Event) => {
    if (still.matches) return;
    const el = e.target === document ? document.scrollingElement : (e.target as Element | null);
    if (!el) return;
    const top = el.scrollTop;
    const before = scrolled.get(el);
    scrolled.set(el, top);
    if (before === undefined) return;
    pushed += (Math.max(-400, Math.min(400, top - before)) * FOLLOW) / 450;
  };
  const addRing = (x: number, y: number, strength: number) => {
    if (still.matches) return;
    rings.push({ x, y, age: 0, strength });
    if (rings.length > RINGS) rings.shift();
  };
  // A tick on a calendar row (the sidebar or the phone's agenda); the big ones also burst, below
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (target?.closest?.(".side-row .tick, .ag-row .ag-tick")) addRing(e.clientX, e.clientY, 0.6);
  };
  const onBurst = (e: Event) => {
    const { x, y } = (e as CustomEvent<BurstDetail>).detail;
    addRing(x, y, 1);
  };
  const onVisibility = () => (document.visibilityState === "visible" ? run() : pause());
  const onMotion = () => {
    pause();
    rings.length = 0;
    size();
    draw();
    run();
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
    // Nothing animating (Reduce motion): redraw the still frame with the new column at once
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
      run();
    } catch {
      // Still broken: the still background behind it shows
    }
  };

  try {
    setup();
  } catch {
    window.clearInterval(remeasure);
    return null;
  }
  draw();
  run();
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
      // Give the graphics memory back now (not by losing the context: a quick remount would find it dead)
      if (prog) gl.deleteProgram(prog);
      gl.deleteBuffer(buf);
      prog = null;
    },
  };
}

export default function SincerelySky() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const sky = start(el);
    return () => sky?.stop();
  }, []);

  return <canvas ref={canvas} className="sincerely-sky" aria-hidden="true" />;
}
