import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The First Love theme's moving water (FirstLoveSky.tsx), put on the page while First Love is the theme. Its code is
// a separate file fetched the first time it goes on, so it costs only the people wearing it (like BatFlock.tsx). It
// follows the light/dark switch: golden hour in light mode, dusk in dark mode. Flipping the switch keeps the same
// water and lets the light glide from one into the other.
const FirstLoveSky = lazyDecoration(() => import("./FirstLoveSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "data-theme"] });
  return () => watch.disconnect();
}

// "light" (golden hour), "dark" (dusk), or "" when First Love isn't on
const version = () => {
  const root = document.documentElement;
  if (root.dataset.skin !== "firstlove") return "";
  return root.dataset.theme === "dark" ? "dark" : "light";
};

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (version()) void import("./FirstLoveSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function FirstLove() {
  const on = useSyncExternalStore(subscribe, version);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <FirstLoveSky dusk={on === "dark"} />
        </Suspense>,
        document.body,
      )
    : null;
}
