import { useEffect, useRef } from "react";
import { BLUR, BOKEH, DOWN, FINAL, HEAD, SCENE, VS } from "./firstLoveShaders";

// The First Love theme's water (lib/shop.ts, public/skins/firstlove.css), always moving behind the page: the low sun breaking into gold on the sea, the shoreline washing in and out, the far water in a
// soft lens blur. Loaded only while one of them is on (FirstLove.tsx), so nobody else downloads it. The picture
// itself is firstLoveShaders.ts.
//
// It moves all the time, everywhere, so it's built to stay cheap:
// - It's one canvas behind the page, drawn by the graphics card. The page scrolls over it without repainting it,
//   and drawing it never repaints the page.
// - It's drawn at about half a million pixels whatever the screen, and stretched to fit. The picture is soft by
//   design (a lens blur, a mist where text sits), so this doesn't show, and a big screen costs the same as a phone.
// - At most 30 frames a second, which is smooth for water and leaves the rest for the app.
// - If a device still can't keep up (frames arriving late), it draws fewer pixels, then fewer frames, rather than
//   make the app stutter.
// - A hidden tab draws nothing. Reduce motion draws one still frame (and again only when the window is resized).
// - The theme turns off the frosted-glass blur on the nav and tab bars (firstlove.css), which would otherwise have to
//   be redone every frame over the moving water.
// If WebGL isn't there, nothing runs and the theme's still gradient (body::before) shows instead.

const FPS = 30;
// Pixels the scene is drawn at, before quality: about 0.5 MP
const BUDGET = 520_000;
const MIN_QUALITY = 0.35;
// Where text sits, the light is held so the theme's text colors keep 4.5:1 (firstlove.css): at golden hour (light
// mode) the lightest text needs the water under it no darker than 0.39 relative luminance, at dusk (dark mode) the
// dimmest needs it no brighter than 0.058. Each has a little margin for the stretching between pixels. Golden hour's
// floor is low on purpose, with darker text to match, so the water keeps its color under the page.
const FLOOR = 0.42;
const CEIL = 0.052;
// The mist's color: each theme's --bg
const BG = { light: [0xf6, 0xe8, 0xd8], dark: [0x12, 0x0b, 0x0a] };

type Target = { tx: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number };
type Prog = { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null };
type Sky = { setDusk: (dusk: boolean) => void; stop: () => void };

function start(canvas: HTMLCanvasElement, startDusk: boolean): Sky | null {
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
  let dusk = startDusk;
  let D = dusk ? 1 : 0;
  let t = 12;
  let quality = 1;
  let fps = FPS;
  let raf = 0;
  let last = 0;
  let lastDraw = 0;
  let dead = false;
  let shown = false;
  let P: Record<"scene" | "down" | "bokeh" | "blur" | "final", Prog> | null = null;
  let RT: Record<"S" | "Q" | "B" | "B2" | "E1" | "E2", Target> | null = null;
  let buf: WebGLBuffer | null = null;

  // Ten specks drifting up past the lens, in screen fractions: x, y, radius, how fast, phase
  const motes = Array.from({ length: 10 }, () => ({
    x: Math.random(),
    y: 0.15 + Math.random() * 0.85,
    r: 0.012 + Math.random() ** 2 * 0.045,
    vx: (Math.random() - 0.5) * 0.006,
    vy: 0.003 + Math.random() * 0.007,
    ph: Math.random() * 6.3,
    tw: 0.3 + Math.random() * 0.5,
  }));
  const M = new Float32Array(40);

  function compile(type: number, src: string) {
    const s = gl!.createShader(type)!;
    gl!.shaderSource(s, src);
    gl!.compileShader(s);
    if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) throw new Error(gl!.getShaderInfoLog(s) ?? "shader");
    return s;
  }

  function program(fs: string): Prog {
    const p = gl!.createProgram()!;
    const parts = [compile(gl!.VERTEX_SHADER, VS), compile(gl!.FRAGMENT_SHADER, HEAD + fs)];
    for (const part of parts) gl!.attachShader(p, part);
    gl!.bindAttribLocation(p, 0, "p");
    gl!.linkProgram(p);
    // Linked, the program keeps what it needs; the shaders go with it when it's deleted
    for (const part of parts) gl!.deleteShader(part);
    if (!gl!.getProgramParameter(p, gl!.LINK_STATUS)) throw new Error(gl!.getProgramInfoLog(p) ?? "program");
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      p,
      u: (name) => {
        if (!cache.has(name)) cache.set(name, gl!.getUniformLocation(p, name));
        return cache.get(name)!;
      },
    };
  }

  function target(w: number, h: number): Target {
    const tx = gl!.createTexture()!;
    gl!.bindTexture(gl!.TEXTURE_2D, tx);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, w, h, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    const fb = gl!.createFramebuffer()!;
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, fb);
    gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, tx, 0);
    return { tx, fb, w, h };
  }

  function dropTargets() {
    if (!RT) return;
    for (const r of Object.values(RT)) {
      gl!.deleteTexture(r.tx);
      gl!.deleteFramebuffer(r.fb);
    }
    RT = null;
  }

  function setup() {
    P = {
      scene: program(SCENE),
      down: program(DOWN),
      bokeh: program(BOKEH),
      blur: program(BLUR),
      final: program(FINAL),
    };
    buf = gl!.createBuffer();
    gl!.bindBuffer(gl!.ARRAY_BUFFER, buf);
    gl!.bufferData(gl!.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl!.STATIC_DRAW);
    gl!.enableVertexAttribArray(0);
    gl!.vertexAttribPointer(0, 2, gl!.FLOAT, false, 0, 0);
    size();
  }

  function size() {
    const cw = canvas.clientWidth || window.innerWidth;
    const ch = canvas.clientHeight || window.innerHeight;
    const scale = Math.min(window.devicePixelRatio || 1, Math.sqrt(BUDGET / (cw * ch))) * quality;
    const w = Math.max(64, Math.round(cw * scale));
    const h = Math.max(64, Math.round(ch * scale));
    if (RT && canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    dropTargets();
    const q: [number, number] = [Math.ceil(w / 4), Math.ceil(h / 4)];
    const e: [number, number] = [Math.ceil(w / 8), Math.ceil(h / 8)];
    RT = { S: target(w, h), Q: target(...q), B: target(...q), B2: target(...q), E1: target(...e), E2: target(...e) };
  }

  function pass(prog: Prog, out: Target | null, tex: [string, Target][], set: (u: Prog["u"]) => void) {
    gl!.useProgram(prog.p);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, out ? out.fb : null);
    gl!.viewport(0, 0, out ? out.w : canvas.width, out ? out.h : canvas.height);
    tex.forEach(([name, r], i) => {
      gl!.activeTexture(gl!.TEXTURE0 + i);
      gl!.bindTexture(gl!.TEXTURE_2D, r.tx);
      gl!.uniform1i(prog.u(name), i);
    });
    set(prog.u);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  function draw() {
    if (!P || !RT) return;
    const { S, Q, B, B2, E1, E2 } = RT;
    const w = canvas.width;
    const h = canvas.height;
    pass(P.scene, S, [], (u) => {
      gl!.uniform2f(u("uRes"), w, h);
      gl!.uniform1f(u("uT"), t);
      gl!.uniform1f(u("uD"), D);
    });
    pass(P.down, Q, [["uTex", S]], (u) => gl!.uniform2f(u("uPx"), 1 / w, 1 / h));
    pass(P.bokeh, B, [["uTex", Q]], (u) => {
      gl!.uniform1f(u("uR"), 0.05);
      gl!.uniform1f(u("uAsp"), w / h);
    });
    // Smooth the bokeh a touch so its edges don't step
    pass(P.blur, B2, [["uTex", B]], (u) => gl!.uniform2f(u("uDir"), 0.8 / B.w, 0));
    pass(P.blur, B, [["uTex", B2]], (u) => gl!.uniform2f(u("uDir"), 0, 0.8 / B.h));
    // The glow: an eighth-size copy, blurred both ways
    pass(P.down, E1, [["uTex", Q]], (u) => gl!.uniform2f(u("uPx"), 1 / Q.w, 1 / Q.h));
    pass(P.blur, E2, [["uTex", E1]], (u) => gl!.uniform2f(u("uDir"), 1.6 / E1.w, 0));
    pass(P.blur, E1, [["uTex", E2]], (u) => gl!.uniform2f(u("uDir"), 0, 1.6 / E1.h));
    motes.forEach((m, i) => M.set([m.x, m.y, m.r, (0.12 + 0.18 * (0.5 + 0.5 * Math.sin(t * m.tw + m.ph))) * (1 - 0.45 * D)], i * 4));
    const bg = dusk ? BG.dark : BG.light;
    pass(
      P.final,
      null,
      [
        ["uS", S],
        ["uB", B],
        ["uG", E1],
      ],
      (u) => {
        gl!.uniform2f(u("uRes"), w, h);
        gl!.uniform2f(u("uCss"), canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
        gl!.uniform1f(u("uT"), t);
        gl!.uniform1f(u("uD"), D);
        gl!.uniform1f(u("uDark"), dusk ? 1 : 0);
        gl!.uniform1f(u("uMist"), 1);
        gl!.uniform1f(u("uFloor"), FLOOR);
        gl!.uniform1f(u("uCeil"), CEIL);
        gl!.uniform3f(u("uBg"), bg[0] / 255, bg[1] / 255, bg[2] / 255);
        gl!.uniform4fv(u("uM[0]"), M);
      },
    );
    // The canvas fades in once there's a picture on it, so it never flashes black first
    if (!shown) {
      shown = true;
      canvas.style.opacity = "1";
    }
  }

  // Frames that arrived late, out of the last 60 drawn: if most were, the device is struggling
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
    // The light/dark switch flipped: the light glides from golden hour into dusk (or back) over a second or two
    const goal = dusk ? 1 : 0;
    D += Math.sign(goal - D) * Math.min(Math.abs(goal - D), dt * 0.6);
    for (const m of motes) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.y > 1.1) {
        m.y = -0.1;
        m.x = Math.random();
      }
      if (m.x < -0.1) m.x = 1.1;
      if (m.x > 1.1) m.x = -0.1;
    }
    draw();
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
  }

  function run() {
    if (dead || raf || !P) return;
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
      if (!P) return;
      size();
      if (!raf) draw();
    });
  };
  const resizes = new ResizeObserver(onResize);
  const onLost = (e: Event) => {
    e.preventDefault();
    pause();
    P = null;
    RT = null;
  };
  const onRestored = () => {
    try {
      setup();
      run();
    } catch {
      // Still broken: the still gradient behind it shows
    }
  };

  try {
    setup();
  } catch {
    return null;
  }
  document.addEventListener("visibilitychange", onVisibility);
  still.addEventListener("change", onMotion);
  resizes.observe(canvas);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  run();

  return {
    setDusk(next) {
      if (next === dusk) return;
      dusk = next;
      if (!raf) {
        D = dusk ? 1 : 0;
        draw();
      }
    },
    stop() {
      dead = true;
      pause();
      cancelAnimationFrame(resizeQueued);
      document.removeEventListener("visibilitychange", onVisibility);
      still.removeEventListener("change", onMotion);
      resizes.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      // Give the graphics memory back now rather than whenever the browser gets to it. Not by losing the context:
      // a canvas only ever has one, so a quick remount (React's development mode mounts everything twice) would
      // find it dead.
      dropTargets();
      if (P) for (const prog of Object.values(P)) gl.deleteProgram(prog.p);
      gl.deleteBuffer(buf);
      P = null;
    },
  };
}

export default function FirstLoveSky({ dusk }: { dusk: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const sky = useRef<Sky | null>(null);

  // Started once per mount, in the mode on at the time; flipping the light/dark switch goes through setDusk below
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    sky.current = start(el, document.documentElement.dataset.theme === "dark");
    return () => {
      sky.current?.stop();
      sky.current = null;
    };
  }, []);

  useEffect(() => {
    sky.current?.setDusk(dusk);
  }, [dusk]);

  return <canvas ref={canvas} className="firstlove-sky" aria-hidden="true" />;
}
