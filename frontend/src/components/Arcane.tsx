import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The Arcane theme's cracked stone (ArcaneSky.tsx), put on the page while Arcane is the theme. Its code is a separate
// file fetched the first time Arcane goes on, so it costs only the people wearing it (like BatFlock.tsx).
const ArcaneSky = lazyDecoration(() => import("./ArcaneSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isArcane = () => document.documentElement.dataset.skin === "arcane";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isArcane()) void import("./ArcaneSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function Arcane() {
  const on = useSyncExternalStore(subscribe, isArcane);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <ArcaneSky />
        </Suspense>,
        document.body,
      )
    : null;
}
