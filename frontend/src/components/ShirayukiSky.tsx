import { useEffect, useRef } from "react";
import { BURST_EVENT, type BurstDetail } from "../lib/confetti";
import { FS, VS } from "./shirayukiShaders";

// The Shirayuki theme's night (lib/shop.ts, public/skins/shirayuki.css): abstract and ethereal, drapes of ice silk
// in the colors of her dress and ribbons looping through a starry night over fractured ice, with snow hanging in the
// air, behind the page. Loaded only while Shirayuki is on (Shirayuki.tsx), so nobody else downloads it. The picture
// itself is shirayukiShaders.ts.
//
// It's a moment held still, and it moves only when you do:
// - Scrolling stirs it: the snow drifts past at different depths and starts to fall, the drapes and the ribbons
//   ripple, and the light swings round so the ice's facets catch it in turn. When the page stops, everything slows and stops where it is, the snow hanging in the air.
// - Ticking something on the calendar sends a frost bloom out from the checkmark: a ring of ice crystals glinting
//   out of the air. A big tick (the confetti's cohort:burst event) sends a bigger one, lights the ribbons up, sets
//   the snow falling for a moment and flares the nav's frosted rim (.sy-lit).
// - When it goes on, the snow falls and the drapes and ribbons ripple for a few seconds before it all comes to rest, so trying
//   it on in the shop shows what it does.
// So it costs nothing while you read. While it moves it's one canvas, one pass, no textures, about 0.56 million
// pixels stretched to fit and at most 30 frames a second, with fewer pixels if a device falls behind. Once it
// settles it draws one sharper frame (up to 1.6 million pixels), since the still picture is what you look at most.
// A hidden tab draws nothing. Reduce motion draws one still frame and never reacts. Without WebGL the theme's still
// background (body::before) shows instead.

const FPS = 30;
// Pixels drawn while moving (before quality) and for the still frame it settles on
const MOVE_BUDGET = 560_000;
const REST_BUDGET = 1_600_000;
const MIN_QUALITY = 0.4;
// Where text sits, the light is held under this relative luminance, so every text color in shirayuki.css keeps
// 4.5:1 (they're checked against 0.072, which leaves a margin for the stretching between pixels and the dither)
const CEIL = 0.066;
// How fast the snow's fall and the ribbons' ripple die away once nothing stirs them (per second): about 3 seconds
// from a full stir to still
const SETTLE = 1.4;
// How long a frost bloom lasts, in seconds, and how many can run at once (uS in the shader)
const BLOOM_LIFE = 2.8;
const BLOOMS = 4;
// The nav's rim stays lit this long after a big tick
const LIT_MS = 900;
// The shader's periods (shirayukiShaders.ts): the snow's fall wraps at 40, the scroll at 2400 pixels, the ribbons
// at a full turn, each so the picture is the same on both sides of the wrap
const FALL_WRAP = 40;
const DRIFT_WRAP = 2400;
const FLOW_WRAP = Math.PI * 2;

type Bloom = { x: number; y: number; age: number; strength: number };
type Sky = { stop: () => void };

// How far an element's box is from the left of the page, ignoring transforms: a page sliding in (.page-slot in
// index.css) would otherwise read as a column that's somewhere else for a moment
function leftOf(el: HTMLElement) {
  let x = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) x += e.offsetLeft;
  return x;
}

// The text column: the page, the nav and the footer's text, padded a little. The night is held dark inside it;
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
    el.classList.add("sy-lit");
    window.setTimeout(() => el.classList.remove("sy-lit"), LIT_MS);
  }
}

const wrap = (n: number, period: number) => ((n % period) + period) % period;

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
  // How fast the snow falls and the ribbons ripple right now (1 is a full stir), and how far each has gone. The
  // scroll's drift eases toward where the page is (driftGoal), so a jump of the page glides rather than snaps.
  let fallVel = still.matches ? 0 : 1;
  let flowVel = still.matches ? 0 : 1;
  let fall = 0;
  let flow = 0;
  let drift = 0;
  let driftGoal = 0;
  let flare = 0;
  const blooms: Bloom[] = [];
  const B = new Float32Array(BLOOMS * 4);
  let t = 0;
  let quality = 1;
  let sharp = false;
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
  // The column the night is held dark in: where it's drawn now, gliding toward where the page is (goal), so moving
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
    B.fill(0);
    blooms.slice(-BLOOMS).forEach((b, i) => B.set([b.x, b.y, b.age, b.strength], i * 4));
    gl!.useProgram(prog);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(u("uRes"), canvas.width, canvas.height);
    gl!.uniform2f(u("uCss"), cw, ch);
    gl!.uniform1f(u("uT"), t);
    // No column found: one that covers everything, so the night is held dark everywhere
    const [left, right] = column ?? [-1e4, 1e4];
    gl!.uniform2f(u("uCol"), left, right);
    gl!.uniform1f(u("uCeil"), CEIL);
    gl!.uniform1f(u("uHot"), 1);
    gl!.uniform1f(u("uFall"), wrap(fall, FALL_WRAP));
    gl!.uniform1f(u("uDrift"), wrap(drift, DRIFT_WRAP));
    gl!.uniform1f(u("uFlow"), wrap(flow, FLOW_WRAP));
    gl!.uniform1f(u("uFlare"), flare);
    gl!.uniform4fv(u("uS[0]"), B);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    // The canvas fades in once there's a picture on it, so it never flashes a blank frame first
    if (!shown) {
      shown = true;
      canvas.style.opacity = "1";
    }
  }

  // Anything left to animate? Once everything has settled the loop stops until the next scroll or tick.
  const busy = () =>
    blooms.length > 0 || fallVel > 0.01 || flowVel > 0.01 || flare > 0.01 || Math.abs(driftGoal - drift) > 0.3;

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
    // The snow falls and the ribbons ripple as fast as they were last stirred, slowing to a stop
    fall += fallVel * dt;
    flow += flowVel * dt * 0.4;
    const ease = Math.exp(-SETTLE * dt);
    fallVel *= ease;
    flowVel *= ease;
    flare *= Math.exp(-2.4 * dt);
    drift += (driftGoal - drift) * Math.min(1, dt * 9);
    for (const b of blooms) b.age += dt;
    while (blooms.length && blooms[0].age > BLOOM_LIFE) blooms.shift();
    glide(dt);
    if (!busy()) {
      // Settled: stop where it is, and draw the still picture sharp
      fallVel = flowVel = flare = 0;
      drift = driftGoal;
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

  // Scrolling slides the snow past by how far the page moved and stirs the fall and the ribbons. Scrolls inside a
  // panel count too (scroll events don't bubble, so they're caught on the way down), each measured against where
  // that scroller was last time.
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
    driftGoal += dy;
    fallVel = Math.min(1.6, fallVel + Math.abs(dy) * 0.006);
    flowVel = Math.min(1.6, flowVel + Math.abs(dy) * 0.005);
    wake();
  };
  const addBloom = (x: number, y: number, strength: number) => {
    if (still.matches) return;
    blooms.push({ x, y, age: 0, strength });
    if (blooms.length > BLOOMS) blooms.shift();
    wake();
  };
  // A tick on a calendar row (the sidebar or the phone's agenda); the big ones also burst, below
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (target?.closest?.(".side-row .tick, .ag-row .ag-tick")) {
      fallVel = Math.min(1.6, fallVel + 0.25);
      addBloom(e.clientX, e.clientY, 0.6);
    }
  };
  const onBurst = (e: Event) => {
    if (still.matches) return;
    const { x, y } = (e as CustomEvent<BurstDetail>).detail;
    flare = 1;
    fallVel = Math.min(1.6, fallVel + 1);
    flowVel = Math.min(1.6, flowVel + 0.8);
    addBloom(x, y, 1);
    lightNav();
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      if (busy()) wake();
    } else pause();
  };
  const onMotion = () => {
    pause();
    fallVel = flowVel = flare = 0;
    drift = driftGoal;
    blooms.length = 0;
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
    // The still frame first, sharp (under Reduce motion it's the only one); otherwise the snow falls from it
    sharp = still.matches;
    setup();
  } catch {
    window.clearInterval(remeasure);
    return null;
  }
  draw();
  wake();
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
      for (const el of bars()) el.classList.remove("sy-lit");
      // Give the graphics memory back now (not by losing the context: a quick remount would find it dead)
      if (prog) gl.deleteProgram(prog);
      gl.deleteBuffer(buf);
      prog = null;
    },
  };
}

export default function ShirayukiSky() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const sky = start(el);
    return () => sky?.stop();
  }, []);

  return <canvas ref={canvas} className="shirayuki-sky" aria-hidden="true" />;
}
