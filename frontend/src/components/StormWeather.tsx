import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// Storm's lightning (StormSky.tsx), put on the page while Storm is the theme. Its code is a separate file fetched the
// first time Storm goes on, so a theme's extra code costs only the people wearing it.
const StormSky = lazyDecoration(() => import("./StormSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isStorm = () => document.documentElement.dataset.skin === "storm";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isStorm()) void import("./StormSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function StormWeather() {
  const on = useSyncExternalStore(subscribe, isStorm);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <StormSky />
        </Suspense>,
        document.body,
      )
    : null;
}
