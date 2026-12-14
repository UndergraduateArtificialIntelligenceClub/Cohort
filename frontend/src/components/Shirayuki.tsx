import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The Shirayuki theme's winter night (ShirayukiSky.tsx), put on the page while Shirayuki is the theme. Its code is a
// separate file fetched the first time Shirayuki goes on, so it costs only the people wearing it (like BatFlock.tsx).
const ShirayukiSky = lazyDecoration(() => import("./ShirayukiSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isShirayuki = () => document.documentElement.dataset.skin === "shirayuki";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isShirayuki()) void import("./ShirayukiSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function Shirayuki() {
  const on = useSyncExternalStore(subscribe, isShirayuki);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <ShirayukiSky />
        </Suspense>,
        document.body,
      )
    : null;
}
