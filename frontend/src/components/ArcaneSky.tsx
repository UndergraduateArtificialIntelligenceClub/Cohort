import { useEffect, useRef } from "react";
import { BURST_EVENT, type BurstDetail } from "../lib/confetti";
import { FS, VS } from "./arcaneShaders";

// The Arcane theme's stone (lib/shop.ts, public/skins/arcane.css): the darkest navy, marbled with cracked veins of
// arcane blue, with light pulsing through them, always moving behind the page. Loaded only while Arcane is on (Arcane.tsx), so nobody
// else downloads it. The picture itself is arcaneShaders.ts.
//
// What moves: pulses of light drift through the veins and they breathe, all the time. Every 8 to 16 seconds a
// surge, a ring of light, runs out from somewhere and lights the veins it passes, and a big tick sends one out from
// the checkmark. Each surge lights the nav's rim for a moment (.arc-lit).
//
// It moves all the time, everywhere, so it's built like First Love's water to stay cheap:
// - One canvas behind the page, drawn by the graphics card in a single pass with no textures. The page scrolls over
//   it without repainting it.
// - About half a million pixels whatever the screen, stretched to fit, and at most 30 frames a second.
// - If frames start arriving late it draws fewer pixels, then fewer frames, rather than make the app stutter.
// - A hidden tab draws nothing. Reduce motion draws one still frame and sends no surges.
// - The theme turns off the frosted-glass blur (arcane.css), which would have to be redone every frame.
// If WebGL isn't there, nothing runs and the theme's still background (body::before) shows instead.

const FPS = 30;
const BUDGET = 520_000;
const MIN_QUALITY = 0.35;
// Where text sits, the light is held under this relative luminance, so every text color in arcane.css keeps 4.5:1
// (they're checked against 0.072, which leaves a margin for the stretching between pixels and the dither)
const CEIL = 0.066;
// How long a surge lasts, in seconds, and how many can be running at once (uS in the shader)
const SURGE_LIFE = 4;
const SURGES = 4;
// The nav's rim stays lit this long after a surge starts
const LIT_MS = 700;

type Surge = { x: number; y: number; born: number; strength: number };
type Sky = { surge: (x: number, y: number, strength: number) => void; stop: () => void };

// How far an element's box is from the left of the page, ignoring transforms: a page sliding in (.page-slot in
// index.css) would otherwise read as a column that's somewhere else for a moment
function leftOf(el: HTMLElement) {
  let x = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) x += e.offsetLeft;
  return x;
}

// The text column: the page, the nav and the footer's text, padded a little. The light is held down inside it;
// beside it, on a wide screen, the veins can burn bright. Null: nothing found, so hold it down everywhere.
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

function lightNav() {
  for (const el of document.querySelectorAll(".nav, .bottom-tabs")) {
    el.classList.add("arc-lit");
    window.setTimeout(() => el.classList.remove("arc-lit"), LIT_MS);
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
  // A random moment, so the light isn't in the same place every time the app opens
  let t = 20 + Math.random() * 200;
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
  // The column the light is held down in: where it's drawn now, gliding toward where the page is (goal), so moving
  // to a page of another width never makes the margins jump
  let goal = measureColumn();
  let column = goal;
  let surges: Surge[] = [];
  const S = new Float32Array(SURGES * 4);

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
  // drawn, which on a page that's busy opening (the Locker) showed as a flash. So it's only changed when the size
  // really changes, and every caller draws straight after, before the browser shows anything.
  function size() {
    const cw = canvas.clientWidth || window.innerWidth;
    const ch = canvas.clientHeight || window.innerHeight;
    const scale = Math.min(window.devicePixelRatio || 1, Math.sqrt(BUDGET / (cw * ch))) * quality;
    const w = Math.max(64, Math.round(cw * scale));
    const h = Math.max(64, Math.round(ch * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }

  function draw() {
    if (!prog) return;
    const cw = canvas.clientWidth || window.innerWidth;
    const ch = canvas.clientHeight || window.innerHeight;
    surges = surges.filter((s) => t - s.born < SURGE_LIFE);
    S.fill(0);
    surges.slice(-SURGES).forEach((s, i) => S.set([s.x, s.y, t - s.born, s.strength], i * 4));
    gl!.useProgram(prog);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(u("uRes"), canvas.width, canvas.height);
    gl!.uniform2f(u("uCss"), cw, ch);
    gl!.uniform1f(u("uT"), t);
    // No column found: one that covers everything, so the light is held down everywhere
    const [left, right] = column ?? [-1e4, 1e4];
    gl!.uniform2f(u("uCol"), left, right);
    gl!.uniform1f(u("uCeil"), CEIL);
    gl!.uniform1f(u("uHot"), 1);
    gl!.uniform4fv(u("uS[0]"), S);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    // The canvas fades in once there's a picture on it, so it never flashes a blank frame first
    if (!shown) {
      shown = true;
      canvas.style.opacity = "1";
    }
  }

  let late = 0;
  let counted = 0;
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (now - lastDraw < 1000 / fps - 3) return;
    const gap = lastDraw ? now - lastDraw : 0;
    lastDraw = now;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    t += dt;
    // The device has been struggling: draw fewer pixels (then fewer frames), resizing before this frame is drawn
    if (gap) {
      counted++;
      if (gap > (1000 / fps) * 1.6) late++;
      if (counted === 60) {
        if (late > 30) {
          if (quality > MIN_QUALITY) {
            quality = Math.max(MIN_QUALITY, quality * 0.75);
            size();
          } else if (fps > 20) fps = 20;
        }
        late = counted = 0;
      }
    }
    glide(dt);
    draw();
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

  function run() {
    if (dead || raf || !prog) return;
    if (still.matches || document.visibilityState !== "visible") {
      if (still.matches) draw();
      return;
    }
    last = lastDraw = 0;
    raf = requestAnimationFrame(frame);
  }

  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  const onVisibility = () => (document.visibilityState === "visible" ? run() : pause());
  const onMotion = () => {
    pause();
    run();
  };
  let resizeQueued = 0;
  const onResize = () => {
    cancelAnimationFrame(resizeQueued);
    resizeQueued = requestAnimationFrame(() => {
      if (!prog) return;
      size();
      // A resized window: jump straight there, since everything else moved at once too
      column = goal = measureColumn();
      draw();
    });
  };
  const resizes = new ResizeObserver(onResize);
  // The column changes with the page (Manage account is narrower than the calendar); checking now and then is
  // cheaper than watching every page for changes
  const remeasure = window.setInterval(() => {
    if (document.visibilityState !== "visible" || !prog) return;
    const next = measureColumn();
    const moved = next?.[0] !== goal?.[0] || next?.[1] !== goal?.[1];
    goal = next;
    // Under Reduce motion nothing is animating, so the one still frame is redrawn with the new column at once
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
  document.addEventListener("visibilitychange", onVisibility);
  still.addEventListener("change", onMotion);
  resizes.observe(canvas);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  run();

  return {
    surge(x, y, strength) {
      if (still.matches || !raf) return;
      surges.push({ x, y, born: t, strength });
      lightNav();
    },
    stop() {
      dead = true;
      pause();
      cancelAnimationFrame(resizeQueued);
      window.clearInterval(remeasure);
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

export default function ArcaneSky() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const sky = start(el);
    if (!sky) return;

    // Quiet surges now and then, from a random spot, a little weaker than a tick's. The first comes soon after it
    // goes on, so trying it on in the shop shows what it does.
    let timer = 0;
    const schedule = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.hidden) {
          sky.surge(Math.random() * window.innerWidth, Math.random() * window.innerHeight, 0.55 + Math.random() * 0.3);
        }
        schedule(8000 + Math.random() * 8000);
      }, ms);
    };
    schedule(700);

    // A big tick: a full surge from the checkmark, and the next quiet one waits so the two don't pile up
    const onBurst = (e: Event) => {
      const { x, y } = (e as CustomEvent<BurstDetail>).detail;
      sky.surge(x, y, 1);
      schedule(6000 + Math.random() * 6000);
    };
    window.addEventListener(BURST_EVENT, onBurst);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(BURST_EVENT, onBurst);
      sky.stop();
    };
  }, []);

  return <canvas ref={canvas} className="arcane-sky" aria-hidden="true" />;
}
