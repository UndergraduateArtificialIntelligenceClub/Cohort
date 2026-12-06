import { useEffect, type Dispatch, type SetStateAction } from "react";

const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);

// Shown on the search button's tooltip
export const SEARCH_SHORTCUT = IS_MAC ? "⌘K" : "Ctrl+K";

// ⌘K on a Mac, Ctrl+K elsewhere, from anywhere in the app: opens search (components/SearchPalette.tsx), or closes
// it again. Not while another popup is open: search would open on top of it, and what it opens would land behind.
export function useSearchShortcut(setOpen: Dispatch<SetStateAction<boolean>>) {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Chrome's autofill sends keydown events with no key
      if (typeof e.key !== "string" || e.key.toLowerCase() !== "k") return;
      if (!(IS_MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey || e.repeat) return;
      const otherPopup = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(
        (el) => !el.classList.contains("search")
      );
      if (otherPopup) return;
      e.preventDefault();
      setOpen((wasOpen) => !wasOpen);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);
}
