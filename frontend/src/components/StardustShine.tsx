import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// Stardust's moving glitter (StardustSky.tsx), put on the page while Stardust is the theme. The glitter's own code is
// a separate file fetched the first time Stardust goes on, so a theme's extra code costs only the people wearing it.
const StardustSky = lazyDecoration(() => import("./StardustSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isStardust = () => document.documentElement.dataset.skin === "stardust";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render, so the
// glitter shows as soon as it did when it was part of the app
if (isStardust()) void import("./StardustSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function StardustShine() {
  const on = useSyncExternalStore(subscribe, isStardust);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <StardustSky />
        </Suspense>,
        document.body,
      )
    : null;
}
