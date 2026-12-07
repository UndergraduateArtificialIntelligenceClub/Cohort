import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";

// What a popup (Sheet, DeadlineModal) needs so the page behind stays out of the way:
// focus moves into the popup and Tab stays inside it, Escape and closing put focus back on what opened it,
// the page behind doesn't scroll, and only a press that starts and ends on the dark background closes it.

// The open popups, newest last. Only the newest one takes Tab and Escape, so Escape on a confirm opened from
// a sheet closes just the confirm.
const stack: HTMLElement[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

// The popup's focusable controls in Tab order, leaving out hidden ones (a collapsed section, a phone-only button)
function focusables(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

let lockedOverflow = "";
let lockedGutter = "";

function lockScroll() {
  const root = document.documentElement;
  lockedOverflow = root.style.overflow;
  lockedGutter = root.style.scrollbarGutter;
  // Keep the scrollbar's space on desktop so the page doesn't jump sideways when it disappears
  if (root.scrollHeight > root.clientHeight) root.style.scrollbarGutter = "stable";
  root.style.overflow = "hidden";
}

function unlockScroll() {
  const root = document.documentElement;
  root.style.overflow = lockedOverflow;
  root.style.scrollbarGutter = lockedGutter;
}

const REDUCE_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");
// How long a closed popup takes to leave: a bit quicker than it took to arrive. Matches .overlay.is-leaving in
// index.css, plus a little so the animation always finishes first.
const LEAVE_MS = 260;

// Popups close from many places (Escape, the background, Cancel, a menu item that opens something else), and each
// one just stops rendering it, so it vanished in one frame. Instead, a copy of it is left in its place that slides
// down (phones) or fades (computers) and then removes itself, so closing matches opening without every caller
// waiting for an animation. The copy can't be clicked, focused or read out, and it's gone in a quarter second.
function leaveBehind(overlay: HTMLElement) {
  if (REDUCE_MOTION.matches) return;
  const ghost = overlay.cloneNode(true) as HTMLElement;
  // A copy has the fields' starting values, not what was typed, so carry those over, and the scroll position
  const fields = overlay.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select");
  const copies = ghost.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select");
  fields.forEach((field, i) => {
    const copy = copies[i];
    if (!copy) return;
    if (field instanceof HTMLInputElement && copy instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio")) {
      copy.checked = field.checked;
    } else if (!(field instanceof HTMLInputElement && field.type === "file")) {
      copy.value = field.value;
    }
  });
  const scrolled = [...overlay.querySelectorAll<HTMLElement>("*")].map((el) => el.scrollTop);
  // React removes the popup right after this. In development, StrictMode also runs a pretend close on opening and
  // keeps the popup, so only leave a copy if it really went.
  queueMicrotask(() => {
    if (overlay.isConnected) return;
    ghost.classList.add("is-leaving");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    for (const el of ghost.querySelectorAll("[id]")) el.removeAttribute("id");
    document.body.appendChild(ghost);
    ghost.querySelectorAll<HTMLElement>("*").forEach((el, i) => {
      if (scrolled[i]) el.scrollTop = scrolled[i];
    });
    setTimeout(() => ghost.remove(), LEAVE_MS);
  });
}

type Options = {
  // Escape. Popups that ask before closing (DeadlineModal's delete) handle it themselves.
  onEscape: () => void;
  // A press that started and ended on the dark background
  onBackdrop: () => void;
};

// Put `ref` and tabIndex={-1} on the role="dialog" element, and spread `backdrop` on the .overlay around it.
export function useDialog({ onEscape, onBackdrop }: Options) {
  const ref = useRef<HTMLDivElement>(null);
  // Read while rendering, before React adds the popup: a field inside with autoFocus takes focus as it's added,
  // before any effect runs, and what opened the popup would be lost
  const [openedBy] = useState(() => document.activeElement);
  // Where focus went when the popup opened, kept so React's dev double-run of effects puts it back the same way
  const firstFocus = useRef<HTMLElement | null>(null);
  const handlers = useRef({ onEscape, onBackdrop });
  useLayoutEffect(() => {
    handlers.current = { onEscape, onBackdrop };
  });
  const pressedBackdrop = useRef(false);

  // On closing, leave a copy that animates out (leaveBehind above). A layout effect, so its cleanup runs before
  // the popup is taken off the page and the copy can be made from it.
  useLayoutEffect(() => {
    const overlay = ref.current?.parentElement;
    if (!overlay?.classList.contains("overlay")) return;
    return () => leaveBehind(overlay);
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // A menu item that opens a confirm and closes its sheet in one go is gone by now, and the sheet has already
    // put focus back on its own opener: return there instead
    const returnTo = openedBy instanceof HTMLElement && openedBy.isConnected ? openedBy : document.activeElement;

    if (stack.length === 0) lockScroll();
    stack.push(dialog);
    // The dialog itself, unless a field inside already took focus. Not the first button: on a phone that would
    // pop up the keyboard, and in Delete account it would be a button that deletes.
    firstFocus.current ??= dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement) : dialog;
    if (!dialog.contains(document.activeElement)) firstFocus.current.focus({ preventScroll: true });

    function onKeyDown(e: KeyboardEvent) {
      if (stack[stack.length - 1] !== dialog) return;
      if (e.key === "Escape") {
        handlers.current.onEscape();
        return;
      }
      if (e.key !== "Tab" || !dialog) return;
      const items = focusables(dialog);
      const first = items[0] ?? dialog;
      const last = items[items.length - 1] ?? dialog;
      const at = document.activeElement;
      if (!dialog.contains(at)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (at === first || at === dialog)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      stack.splice(stack.indexOf(dialog), 1);
      if (stack.length === 0) unlockScroll();
      if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus({ preventScroll: true });
    };
  }, [openedBy]);

  // Selecting text in a box and letting go outside the popup also counts as a click on the background, and used
  // to close it (and throw the edits away), so the press has to start there too
  const backdrop = {
    onMouseDown: (e: MouseEvent) => {
      pressedBackdrop.current = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent) => {
      if (pressedBackdrop.current && e.target === e.currentTarget) handlers.current.onBackdrop();
      pressedBackdrop.current = false;
    },
  };

  return { ref, backdrop };
}
