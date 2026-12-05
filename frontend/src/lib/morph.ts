import { flushSync } from "react-dom";

// The deadline editor opens out of the row (or Add button) it replaces and folds back into it as one shape, using
// the browser's view transitions: the editor and that row share a name (morphName), so the browser animates one
// into the other instead of removing one and showing the other. The rows and headings around it carry names too,
// so they slide to their new places, and a scroll made while it opens (to bring it into view) slides the page
// rather than jumping. The look is in index.css ("The editor's morph").
// Names are only switched on while a morph runs (html[data-morph]), so they cost nothing the rest of the time.
// Without view transitions, or for people who asked for less motion, the change just happens at once.

type Kind = "open" | "close";

let running: Promise<void> | null = null;
let current: ViewTransition | null = null;
let count = 0;

// While a morph is on screen the browser hit-tests its picture, so a tap lands on the page itself (<html>) and does
// nothing: someone tapping When or a day right after opening would lose that tap. So a click on <html> during a
// morph ends the morph at once (the page underneath is already in its final place) and is handed to whatever is
// really under the pointer.
function passThrough(e: MouseEvent) {
  if (!current || e.target !== document.documentElement) return;
  current.skipTransition();
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  if (!(hit instanceof HTMLElement) || hit === document.documentElement) return;
  e.stopPropagation();
  hit.closest<HTMLElement>("input, textarea, select")?.focus();
  hit.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }));
}
window.addEventListener("click", passThrough, true);

export function morph(update: () => void, kind: Kind = "open") {
  const root = document.documentElement;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (calm || typeof document.startViewTransition !== "function") {
    flushSync(update);
    return;
  }
  const mine = ++count;
  root.dataset.morph = kind;
  const transition = document.startViewTransition(() => {
    const before = window.scrollY;
    flushSync(update);
    // Anything that scrolled the page while updating (bringing the editor into view) slides with the morph
    root.style.setProperty("--morph-scroll", `${window.scrollY - before}px`);
  });
  current = transition;
  // A morph started while this one runs skips its animation (the update still happens). That rejects `ready`, which
  // isn't an error here, so it's caught instead of showing up as one in the console.
  transition.ready.catch(() => {});
  running = transition.finished.catch(() => {});
  running.then(() => {
    if (mine !== count) return;
    running = null;
    current = null;
    delete root.dataset.morph;
    root.style.removeProperty("--morph-scroll");
  });
}

// Run something once the morph on screen (if any) has finished, so it measures and scrolls the real page
export function afterMorph(run: () => void) {
  if (running) running.then(run);
  else requestAnimationFrame(run);
}

// The shared name for a deadline's row and its editor, or for the Add button and a new one's editor.
// Names must be CSS identifiers, so anything else in an id becomes "_".
export function morphName(id?: string | null): string {
  return `ed-${(id ?? "add").replace(/[^\w-]/g, "_")}`;
}
