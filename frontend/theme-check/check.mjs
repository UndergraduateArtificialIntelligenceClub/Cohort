// The theme check: opens Cohort's main screens in every shop theme (and none), in light and dark, on a laptop and a
// phone, and fails when text is too faint to read: under 4.5:1 against what's actually behind it, or 3:1 for large
// text (the WCAG AA rule every theme already promises, see "Looks from the shop" in CLAUDE.md). It measures the
// screen, not the CSS, so text over a theme's picture or WebGL sky is judged against the pixels it sits on.
//
//   npm ci && npx playwright install chromium     once
//   npm test                                     every theme (a few minutes)
//   npm test -- aurora storm                     only these themes ("none" is the app with no theme)
//   npm test -- --shots                          also save a picture of every screen, to look through by eye
//   npm test -- --update-known                   accept what fails now as known (see below)
//
// How: the app is built pointing at a made-up Supabase (fake-data.mjs) and logged in as a made-up student, so every
// screen has real-looking content. For each screen it notes where each piece of text is and its color, hides all the
// text, takes a screenshot, and compares the text's color with the pixels that were behind it (the darkest 10% for
// dark text, so a few stars in a sky don't count, but a bright half of a gradient does).
//
// What fails is listed below the run, with a picture of each screen that has a problem (the text boxed in red) in
// theme-check/report/. In CI those pictures are attached to the run as "theme-check-report".
//
// known-problems.json lists problems that were already there when this check was added, so CI fails only on new ones.
// Fix one and it drops off the next time someone runs --update-known; never add to it to get a new theme through.
// Each is "theme mode screen element", without the text itself, because the made-up dates and times change daily.
//
// Not checked: text inside pictures, placeholder text in empty inputs, disabled buttons (WCAG leaves those out), the
// shop's small theme previews, and popups that need a tap to open. Wrong-looking art is for a person to see: use
// --shots.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { chromium } from "playwright";
import { PNG } from "pngjs";
import { answer, FAKE_KEY, FAKE_URL, OPEN_CHAT, SESSION, SESSION_KEY } from "./fake-data.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const FRONTEND = new URL("..", import.meta.url).pathname;
const BUILD = `${HERE}.build`;
const REPORT = `${HERE}report`;
const KNOWN = `${HERE}known-problems.json`;
const PORT = 5196;
const ORIGIN = `http://localhost:${PORT}`;

const args = process.argv.slice(2);
const shots = args.includes("--shots");
const updateKnown = args.includes("--update-known");
// --shard=2/3: every third theme, starting with the second, so CI can check them on three machines at once
const [shard, shards] = (args.find((a) => a.startsWith("--shard="))?.slice(8) ?? "1/1").split("/").map(Number);
const wanted = args.filter((a) => !a.startsWith("--"));

// Every theme the shop sells is a stylesheet in public/skins/; "" is the app with none on
const ALL = ["", ...readdirSync(`${FRONTEND}public/skins`).filter((f) => f.endsWith(".css")).map((f) => f.slice(0, -4)).sort()];
const THEMES = (wanted.length ? ALL.filter((t) => wanted.includes(t || "none")) : ALL).filter((_, i) => i % shards === shard - 1);
const unknown = wanted.filter((w) => !ALL.includes(w === "none" ? "" : w));
if (unknown.length) {
  console.error(`No theme called ${unknown.join(", ")}. The themes are: none, ${ALL.slice(1).join(", ")}`);
  process.exit(2);
}

const VIEWPORTS = {
  laptop: { viewport: { width: 1280, height: 860 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};

const SCREENS = [
  { name: "Calendar", path: "/" },
  // On a laptop the planner is beside the calendar already. The Calendar reads ?view= only as it opens: load it afresh
  { name: "Plan", path: "/?view=plan", only: "phone", reload: true },
  // The hours down the side (Week and Day draw the same way)
  { name: "Week", path: "/?view=week", reload: true },
  { name: "Upload", path: "/upload" },
  // What a course link opens (the same page a logged-out visitor sees, minus its own top bar)
  { name: "Course", path: "/c/cmput-174" },
  { name: "Chat", path: `/classmates?conversation=${OPEN_CHAT}` },
  { name: "Locker", path: "/locker" },
  { name: "Shop", path: "/shop" },
  { name: "Account", path: "/account" },
];

const label = (theme) => theme || "none";

// ---------- Build the app against the fake Supabase, and serve it ----------

// Vite itself, not through npx: on Linux, stopping npx left the preview server running, and the check never exited
const VITE = `${FRONTEND}node_modules/vite/bin/vite.js`;
function vite(argv, opts = {}) {
  return spawn(process.execPath, [VITE, ...argv], { cwd: FRONTEND, stdio: ["ignore", "pipe", "pipe"], ...opts });
}

async function build() {
  const env = { ...process.env, VITE_SUPABASE_URL: FAKE_URL, VITE_SUPABASE_ANON_KEY: FAKE_KEY };
  // The built app, not the dev server: in development the app's styles load after the theme's, the wrong way round
  const child = vite(["build", "--outDir", BUILD, "--emptyOutDir", "--logLevel", "error"], { env });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const code = await new Promise((done) => child.on("close", done));
  if (code !== 0) throw new Error(`Building the app failed:\n${log}`);
}

async function serve() {
  const child = vite(["preview", "--outDir", BUILD, "--port", String(PORT), "--strictPort"]);
  child.stderr.on("data", (d) => process.stderr.write(d));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(ORIGIN)).ok) return child;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error(`The built app didn't start on ${ORIGIN}`);
}

// ---------- Contrast ----------

const channel = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const hex = (rgb) => "#" + rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");

// How readable one piece of text is against the screenshot taken with the text hidden: the contrast that 90% of the
// pixels behind it reach. Its color is mixed over each pixel when it's see-through (its own alpha times its opacity).
function measure(png, item) {
  const [tr, tg, tb, ta] = item.color;
  const alpha = ta * item.opacity;
  const ratios = [];
  const behind = [];
  for (const r of item.rects) {
    const step = Math.max(1, Math.floor(Math.sqrt((r.w * r.h) / 400)));
    for (let y = Math.floor(r.y); y < r.y + r.h && y < png.height; y += step) {
      for (let x = Math.floor(r.x); x < r.x + r.w && x < png.width; x += step) {
        const i = (png.width * y + x) * 4;
        const bg = [png.data[i], png.data[i + 1], png.data[i + 2]];
        const fg = [tr * alpha + bg[0] * (1 - alpha), tg * alpha + bg[1] * (1 - alpha), tb * alpha + bg[2] * (1 - alpha)];
        ratios.push(ratio(fg, bg));
        behind.push(bg);
      }
    }
  }
  if (!ratios.length) return null;
  const order = ratios.map((_, i) => i).sort((a, b) => ratios[a] - ratios[b]);
  const at = order[Math.floor(order.length * 0.1)];
  return { ratio: ratios[at], behind: behind[at], text: [tr, tg, tb] };
}

// In the page: every piece of text a person can see, where it is and its color (as plain sRGB, whatever color space
// the CSS wrote it in: a 1x1 canvas does the converting)
function collectText() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const rgba = (css) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return a === 0 ? [0, 0, 0, 0] : [r / (a / 255), g / (a / 255), b / (a / 255), a / 255];
  };
  const opacityOf = new Map();
  const opacity = (el) => {
    if (!el) return 1;
    if (!opacityOf.has(el)) opacityOf.set(el, parseFloat(getComputedStyle(el).opacity) * opacity(el.parentElement));
    return opacityOf.get(el);
  };
  const describe = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 3; e = e.parentElement) {
      const cls = [...e.classList].filter((c) => !c.includes(":") && !c.includes("[")).slice(0, 2);
      parts.unshift(e.tagName.toLowerCase() + cls.map((c) => "." + c).join(""));
    }
    return parts.join(" > ");
  };
  const W = innerWidth;
  const H = innerHeight;
  const out = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.replace(/\s+/g, " ").trim();
    // Letters or digits: an emoji or a lone "·" has no color of its own to judge
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    const el = node.parentElement;
    if (!el || el.closest("svg, .theme-mock, [data-theme-check-skip], :disabled, [aria-disabled='true'], [inert]")) continue;
    const style = getComputedStyle(el);
    if (style.visibility !== "visible") continue;
    // Only for screen readers (.sr-only, a 1px box): not on screen
    const box = el.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue;
    const op = opacity(el);
    if (op < 0.05) continue;
    range.selectNodeContents(node);
    const rects = [];
    for (const r of range.getClientRects()) {
      const x = Math.max(0, r.left);
      const y = Math.max(0, r.top);
      const w = Math.min(W, r.right) - x;
      const h = Math.min(H, r.bottom) - y;
      if (w >= 2 && h >= 4) rects.push({ x, y, w, h });
    }
    if (!rects.length) continue;
    // Behind something else (a sheet, the nav bar over a scrolled page): not what's on screen
    const r = rects[0];
    const top = document.elementFromPoint(r.x + r.w / 2, r.y + r.h / 2);
    if (top && !el.contains(top) && !top.contains(el)) continue;
    // Text drawn by its background (background-clip: text) has a see-through fill: can't be measured this way
    const color = rgba(style.webkitTextFillColor || style.color);
    if (color[3] < 0.05) continue;
    const size = parseFloat(style.fontSize);
    const weight = parseInt(style.fontWeight, 10) || 400;
    out.push({ text: text.slice(0, 60), where: describe(el), color, opacity: op, rects, large: size >= 24 || (size >= 18.66 && weight >= 700) });
  }
  return out;
}

const HIDE_TEXT = `*, *::before, *::after {
  color: transparent !important; -webkit-text-fill-color: transparent !important;
  text-decoration-color: transparent !important; caret-color: transparent !important;
  transition: none !important; animation-play-state: paused !important; }`;

// ---------- One theme, one mode, one device ----------

// Waits until the screen has stopped changing: nothing still loading (a screen's code, data, pictures and theme
// can come in a few steps), its text and pictures the same for half a second, and its fonts in. At most 10 seconds.
async function settle(page, loading) {
  const end = Date.now() + 10_000;
  const snapshot = () =>
    page.evaluate(() => {
      const images = [...document.images];
      return `${document.body.innerText.length}|${images.length}|${images.filter((i) => i.complete).length}`;
    });
  await page.waitForTimeout(150);
  let last = await snapshot();
  for (let same = 0; same < 5 && Date.now() < end; ) {
    await page.waitForTimeout(100);
    const now = await snapshot();
    same = now === last && loading.size === 0 ? same + 1 : 0;
    last = now;
  }
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
}

// In the page: where every piece of text is, to tell whether anything moved while the screen was being measured
function textPlaces() {
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const out = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue.trim()) continue;
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (r.width) out.push(`${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}`);
  }
  return out.join(" ");
}

async function checkOne(browser, theme, mode, device) {
  const context = await browser.newContext({ ...VIEWPORTS[device], reducedMotion: "reduce", colorScheme: mode });
  const problems = [];
  const notes = [];
  try {
    await context.route(`${FAKE_URL}/**`, (route) => route.fulfill(answer(route.request(), theme)));
    // Realtime would keep trying to connect to the fake Supabase: there's nothing live to show
    await context.routeWebSocket(/theme-check\.test/, (ws) => ws.close());
    await context.addInitScript(
      ({ key, session, mode, theme }) => {
        localStorage.setItem(key, JSON.stringify(session));
        localStorage.setItem("cohort:theme", mode);
        if (theme) localStorage.setItem("cohort:skin", theme);
        // No transitions: a color fading in as the theme lands would be measured halfway, differently each run.
        // What's judged is where every color ends up
        document.addEventListener("DOMContentLoaded", () => {
          const style = document.createElement("style");
          style.textContent = "*, *::before, *::after { transition: none !important; }";
          document.head.append(style);
        });
      },
      { key: SESSION_KEY, session: SESSION, mode, theme },
    );
    const page = await context.newPage();
    // What the page is still waiting for, so a screen is measured only once it's all in
    const loading = new Set();
    page.on("request", (r) => loading.add(r));
    page.on("requestfinished", (r) => loading.delete(r));
    page.on("requestfailed", (r) => loading.delete(r));
    page.on("pageerror", (e) => notes.push(`script error: ${e.message.split("\n")[0].slice(0, 140)}`));
    page.on("response", (r) => {
      if (r.url().startsWith(ORIGIN) && r.status() >= 400) notes.push(`${r.status()} ${r.url().slice(ORIGIN.length)}`);
    });

    await page.goto(ORIGIN + "/");
    await settle(page, loading);
    const on = await page.evaluate(() => ({ skin: document.documentElement.dataset.skin ?? "", mode: document.documentElement.dataset.theme ?? "light" }));
    if (on.skin !== theme) {
      problems.push({ screen: "Calendar", key: `${label(theme)} ${mode} theme-missing`, text: `the theme didn't go on (the page has "${label(on.skin)}")` });
      return { problems, notes };
    }
    // A theme made for one mode (Storm is always dark) looks the same either way: check it once
    if (on.mode !== mode) return { skipped: true, problems, notes };

    for (const screen of SCREENS) {
      if (screen.only && screen.only !== device) continue;
      if (screen.reload) {
        await page.goto(ORIGIN + screen.path);
        await settle(page, loading);
      } else if (screen.path !== "/") {
        await page.evaluate((path) => {
          history.pushState(null, "", path);
          dispatchEvent(new PopStateEvent("popstate"));
        }, screen.path);
        await settle(page, loading);
      }
      const name = `${label(theme)}-${mode}-${device}-${screen.name.toLowerCase()}`;
      // Something that moves the text between noting where it is and the screenshot without it (a late picture, a
      // list filling in) would compare text with the wrong pixels: when that happens, wait and measure again
      let items, shown, bare;
      for (let attempt = 1; ; attempt++) {
        const before = await page.evaluate(textPlaces);
        items = await page.evaluate(collectText);
        shown = await page.screenshot();
        const hide = await page.addStyleTag({ content: HIDE_TEXT });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        bare = PNG.sync.read(await page.screenshot());
        const after = await page.evaluate(textPlaces);
        await hide.evaluate((el) => el.remove());
        if (before === after) break;
        if (attempt === 3) {
          notes.push(`${mode}, ${device}, ${screen.name}: kept moving, measured anyway`);
          break;
        }
        await settle(page, loading);
      }
      if (shots) writeFileSync(`${REPORT}/all/${name}.jpg`, await page.screenshot({ type: "jpeg", quality: 70 }));

      const bad = [];
      for (const item of items) {
        const m = measure(bare, item);
        const need = item.large ? 3 : 4.5;
        // Text just above the line is noted too, never failed: an animated sky draws a slightly different frame each
        // run, so text at 4.55:1 here could be 4.45:1 in CI. Being on the known list keeps that from failing at random
        if (m && m.ratio < need + 0.2) bad.push({ item, ...m, need, near: m.ratio >= need });
      }
      if (!bad.length) continue;
      const fresh = bad.filter((b) => !b.near && !known.has(`${label(theme)} ${mode} ${screen.name} ${b.item.where}`));
      for (const b of bad) {
        problems.push({
          screen: screen.name,
          near: b.near,
          key: `${label(theme)} ${mode} ${screen.name} ${b.item.where}`,
          text: `"${b.item.text}" is ${b.ratio.toFixed(2)}:1, needs ${b.need}:1 (${hex(b.text)} on ${hex(b.behind)}, ${b.item.where})`,
        });
      }
      if (fresh.length) writeFileSync(`${REPORT}/${name}.png`, PNG.sync.write(boxed(PNG.sync.read(shown), fresh.flatMap((b) => b.item.rects))));
    }
  } catch (e) {
    problems.push({ screen: "-", crashed: true, key: `${label(theme)} ${mode} ${device} crashed`, text: `the check itself failed: ${e.message.split("\n")[0]}` });
  } finally {
    await context.close();
  }
  return { problems, notes };
}

// Red boxes around the text that's too faint, on the screenshot with the text showing
function boxed(png, rects) {
  const paint = (x, y) => {
    if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
    const i = (png.width * y + x) * 4;
    png.data.set([255, 0, 64, 255], i);
  };
  for (const r of rects) {
    const [x0, y0, x1, y1] = [Math.floor(r.x) - 2, Math.floor(r.y) - 2, Math.ceil(r.x + r.w) + 1, Math.ceil(r.y + r.h) + 1];
    for (let t = 0; t < 2; t++) {
      for (let x = x0; x <= x1; x++) (paint(x, y0 - t), paint(x, y1 + t));
      for (let y = y0; y <= y1; y++) (paint(x0 - t, y), paint(x1 + t, y));
    }
  }
  return png;
}

// ---------- Run ----------

const known = new Set(existsSync(KNOWN) ? JSON.parse(readFileSync(KNOWN, "utf8")) : []);
const started = Date.now();
rmSync(REPORT, { recursive: true, force: true });
mkdirSync(shots ? `${REPORT}/all` : REPORT, { recursive: true });

console.log("Building the app against the made-up Supabase…");
await build();
const server = await serve();
// WebGL in a headless browser with no graphics card (CI) goes through SwiftShader, Chrome's software renderer
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });

const jobs = THEMES.flatMap((theme) => ["light", "dark"].flatMap((mode) => Object.keys(VIEWPORTS).map((device) => ({ theme, mode, device }))));
const results = new Map(THEMES.map((t) => [t, []]));
const notes = new Set();
let done = 0;
const workers = Math.max(1, Math.min(4, cpus().length - 1));
console.log(`Checking ${THEMES.length} theme${THEMES.length === 1 ? "" : "s"} (${jobs.length} runs, ${workers} at a time)…`);

let next = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++];
    let result = await checkOne(browser, job.theme, job.mode, job.device);
    // A run that broke (a screenshot timing out on a busy machine) gets one more go before it counts
    if (result.problems.some((p) => p.crashed)) {
      result = await checkOne(browser, job.theme, job.mode, job.device);
      if (!result.problems.some((p) => p.crashed)) notes.add(`${label(job.theme)}: ${job.mode}, ${job.device} needed a second try`);
    }
    for (const p of result.problems) results.get(job.theme).push({ ...job, ...p });
    for (const n of result.notes) notes.add(`${label(job.theme)}: ${n}`);
    done++;
    if (process.stdout.isTTY) process.stdout.write(`\r  ${done}/${jobs.length}`);
  }
}
try {
  await Promise.all(Array.from({ length: workers }, worker));
} finally {
  if (process.stdout.isTTY) process.stdout.write("\r");
  await browser.close();
  server.kill();
}

let failing = 0;
const found = new Set();
for (const [theme, problems] of results) {
  for (const p of problems) found.add(p.key);
  const fresh = problems.filter((p) => !p.near && !known.has(p.key));
  const old = new Set(problems.filter((p) => !p.near && known.has(p.key)).map((p) => p.key)).size;
  const also = old ? ` (and ${old} known)` : "";
  if (!fresh.length) {
    console.log(`✓ ${label(theme)}${also}`);
    continue;
  }
  failing++;
  console.log(`✗ ${label(theme)}: ${fresh.length} new problem${fresh.length === 1 ? "" : "s"}${also}`);
  // The same element is usually too faint on both devices: say it once
  const said = new Set();
  for (const p of fresh) {
    if (said.has(p.key + p.text)) continue;
    said.add(p.key + p.text);
    console.log(`    ${p.mode}, ${p.device}, ${p.screen}: ${p.text}`);
  }
}
if (notes.size) {
  console.log("\nAlso seen (not failures):");
  for (const n of notes) console.log(`  ${n}`);
}

// Everything found this time, near-misses included, to compare two runs
writeFileSync(`${REPORT}/found.json`, JSON.stringify([...found].sort(), null, 2) + "\n");

// Known problems for the themes checked this time that didn't happen: fixed
const checked = new Set(THEMES.map(label));
const fixed = [...known].filter((k) => checked.has(k.split(" ")[0]) && !found.has(k));
if (updateKnown) {
  const kept = [...known].filter((k) => !checked.has(k.split(" ")[0]));
  writeFileSync(KNOWN, JSON.stringify([...new Set([...kept, ...found])].sort(), null, 2) + "\n");
  console.log(`\nknown-problems.json now lists ${kept.length + found.size} problems.`);
  process.exit(0);
}
if (fixed.length) {
  console.log(`\n${fixed.length} known problem${fixed.length === 1 ? " is" : "s are"} fixed now. Run npm test -- --update-known to take ${fixed.length === 1 ? "it" : "them"} off the list.`);
}
const took = Math.round((Date.now() - started) / 1000);
if (failing) {
  console.log(`\n${failing} of ${THEMES.length} themes have new text that's hard to read. Pictures of each, boxed in red, are in frontend/theme-check/report/. (${took}s)`);
  process.exit(1);
}
console.log(`\nNo new problems. (${took}s)`);
// Anything still open (a stray connection) must not keep CI waiting
process.exit(0);
