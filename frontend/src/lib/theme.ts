import { useSyncExternalStore } from "react";

// Light or dark mode. "system" (the default) follows the phone or computer and switches when it does; "light" and
// "dark" stick on this device. The choice is in the account menu. index.css keys dark mode on <html data-theme="dark">,
// and the little script in index.html sets it before the first paint, so a dark reload never flashes white. That
// script repeats KEY and the two page colors below, as do its theme-color tags and public/manifest.webmanifest;
// keep them the same.

export type Theme = "system" | "light" | "dark";

const KEY = "cohort:theme";
const DARK = window.matchMedia("(prefers-color-scheme: dark)");
// --bg in index.css, for the phone's status bar and browser chrome
const BAR_COLOR = { light: "#f5f5f1", dark: "#0d0d0c" };

// Shop themes that are one look whatever is picked in the account menu: Stardust only comes in dark (a black glitter
// watch dial can't be pale), Chrome and Heavenly only in light (liquid silver, a pastel dawn sky). While one is on, the page stays in its mode, so
// that mode's rules in index.css apply and the other's never mix in, and the choice comes back when it's taken off.
// Each one's --bg is here for the status bar. lib/shop.ts applySkin calls refreshTheme() when the theme changes, and
// saves pinOf() on the device for index.html's script, so a reload never flashes the other mode. A new one-mode theme
// is one line here.
const PINNED: Record<string, { mode: "light" | "dark"; bar: string }> = {
  stardust: { mode: "dark", bar: "#05060c" },
  chrome: { mode: "light", bar: "#d3d7dc" },
  heavenly: { mode: "light", bar: "#ece6f2" },
  storm: { mode: "dark", bar: "#040a0c" },
  // Bats flying through violet light at night
  batflock: { mode: "dark", bar: "#07050d" },
  // A misty lake in the rain, painted in ink
  westlake: { mode: "light", bar: "#e6ebe7" },
  // Navy stone marbled with cracked veins of arcane blue
  arcane: { mode: "dark", bar: "#05060f" },
  // A library after dark, under one green lamp
  readingroom: { mode: "dark", bar: "#0d1512" },
  // A darkroom under the red safelight
  darkroom: { mode: "dark", bar: "#140708" },
  // Northern lights over a snowy mountain and a frozen lake
  aurora: { mode: "dark", bar: "#040c0d" },
  // Faceted moonstone crystal set in black, under a moon
  moonstone: { mode: "dark", bar: "#05070b" },
  // An ethereal winter night by frozen water: a veil of ice fabric, silk ribbons, snow hanging in the air
  shirayuki: { mode: "dark", bar: "#050a17" },
  // Black crystal glittering where a studio light falls on it
  obsidian: { mode: "dark", bar: "#07070a" },
  // Clear shallow water on a bright day, with clouds lying on it and petals floating by
  sincerely: { mode: "light", bar: "#dff1f3" },
  // Downtown at night from the pavement, looking up: black towers, lit windows, a moon behind cloud
  nocturne: { mode: "dark", bar: "#050506" },
  // Someone asleep in a meadow under a heavy sky, in black and white
  peace: { mode: "dark", bar: "#0a0a0a" },
};

// What index.html's script reads back on the next load: "dark|#05060c", or null for a theme that follows the switch
export function pinOf(skin: string): string | null {
  const pinned = PINNED[skin];
  return pinned ? `${pinned.mode}|${pinned.bar}` : null;
}

const listeners = new Set<() => void>();

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    // Storage blocked (some private modes): follow the system
    return "system";
  }
}

let theme = readTheme();

const REDUCE_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");
// How long the new colors take to spread over the page
const REVEAL_MS = 520;

// Where on screen the switch was pressed, so the new colors spread out from there. Null: fade the whole page.
type Origin = { x: number; y: number } | null;

// The mode last asked for. A switch with a glide (below) lands a moment later, so this, not <html data-theme>, is
// what a second switch right after it compares with (trying Stardust on in the shop and straight off again)
let asked = document.documentElement.dataset.theme;

function apply(origin: Origin = null) {
  const root = document.documentElement;
  const pinned = PINNED[root.dataset.skin ?? ""];
  const resolved = pinned?.mode ?? (theme === "system" ? (DARK.matches ? "dark" : "light") : theme);
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute("content", pinned?.bar ?? BAR_COLOR[resolved]);
  }
  // index.html already set it before the first paint
  if (asked === resolved) return;
  asked = resolved;
  // Switch in one step: buttons with color transitions would otherwise fade over late and flash pale on dark for a
  // moment. index.css turns transitions off while this is set; it's cleared once the new colors have painted.
  const swap = () => {
    root.dataset.themeSwitching = "";
    root.dataset.theme = resolved;
  };
  const done = () => requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.themeSwitching));

  // Browsers with view transitions (recent Safari, Chrome and Edge) glide from one look to the other: a picture of
  // the old page stays underneath while the new one spreads out in a circle from the switch, or fades in when the
  // phone or computer changed mode on its own. Other browsers, a hidden tab and Reduce motion switch at once.
  if (!document.startViewTransition || REDUCE_MOTION.matches || document.visibilityState !== "visible") {
    swap();
    done();
    return;
  }
  root.dataset.themeReveal = "";
  const transition = document.startViewTransition(swap);
  transition.ready
    .then(() => {
      const keyframes = origin
        ? {
            clipPath: [
              `circle(0px at ${origin.x}px ${origin.y}px)`,
              // Far enough to reach the corner furthest from the switch
              `circle(${Math.hypot(
                Math.max(origin.x, window.innerWidth - origin.x),
                Math.max(origin.y, window.innerHeight - origin.y),
              )}px at ${origin.x}px ${origin.y}px)`,
            ],
          }
        : { opacity: [0, 1] };
      root.animate(keyframes, {
        duration: origin ? REVEAL_MS : 320,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
        pseudoElement: "::view-transition-new(root)",
      });
    })
    .catch(() => {});
  transition.finished.finally(() => {
    delete root.dataset.themeReveal;
    done();
  });
}

function update(next: Theme, origin: Origin = null) {
  theme = next;
  apply(origin);
  for (const listener of listeners) listener();
}

apply();
DARK.addEventListener("change", () => apply());
// Picked in another tab of Cohort: switch this one too
window.addEventListener("storage", (e) => {
  if (e.key === KEY || e.key === null) update(readTheme());
});

// The shop theme changed (lib/shop.ts applySkin): one pinned to light or dark may have gone on or come off
export function refreshTheme() {
  apply();
}

// `from`: the button that was pressed, so the new colors spread out from it
export function setTheme(next: Theme, from?: Element) {
  try {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Storage blocked: the choice lasts until the page closes
  }
  const box = from?.getBoundingClientRect();
  update(next, box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, () => theme);
}
