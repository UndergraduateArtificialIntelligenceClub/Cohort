import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The Bat Flock theme's flock (BatFlockSky.tsx), put on the page while Bat Flock is the theme. Its code is a separate
// file fetched the first time Bat Flock goes on, so it costs only the people wearing it (like StardustShine.tsx).
const BatFlockSky = lazyDecoration(() => import("./BatFlockSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isBatFlock = () => document.documentElement.dataset.skin === "batflock";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isBatFlock()) void import("./BatFlockSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function BatFlock() {
  const on = useSyncExternalStore(subscribe, isBatFlock);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <BatFlockSky />
        </Suspense>,
        document.body,
      )
    : null;
}
