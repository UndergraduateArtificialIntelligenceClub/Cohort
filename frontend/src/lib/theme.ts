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
const BAR_COLOR = { light: "#ffffff", dark: "#111312" };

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

function apply() {
  const resolved = theme === "system" ? (DARK.matches ? "dark" : "light") : theme;
  const root = document.documentElement;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute("content", BAR_COLOR[resolved]);
  }
  // index.html already set it before the first paint
  if (root.dataset.theme === resolved) return;
  // Switch in one step: buttons with color transitions would otherwise fade over late and flash pale on dark for a
  // moment. index.css turns transitions off while this is set; it's cleared once the new colors have painted.
  root.dataset.themeSwitching = "";
  root.dataset.theme = resolved;
  requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.themeSwitching));
}

function update(next: Theme) {
  theme = next;
  apply();
  for (const listener of listeners) listener();
}

apply();
DARK.addEventListener("change", apply);
// Picked in another tab of Cohort: switch this one too
window.addEventListener("storage", (e) => {
  if (e.key === KEY || e.key === null) update(readTheme());
});

export function setTheme(next: Theme) {
  try {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Storage blocked: the choice lasts until the page closes
  }
  update(next);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, () => theme);
}
