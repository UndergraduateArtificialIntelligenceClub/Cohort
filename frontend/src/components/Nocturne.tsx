import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The Nocturne theme's night (NocturneSky.tsx), put on the page while Nocturne is the theme. Its code is a
// separate file fetched the first time Nocturne goes on, so it costs only the people wearing it (like BatFlock.tsx).
const NocturneSky = lazyDecoration(() => import("./NocturneSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isNocturne = () => document.documentElement.dataset.skin === "nocturne";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isNocturne()) void import("./NocturneSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function Nocturne() {
  const on = useSyncExternalStore(subscribe, isNocturne);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <NocturneSky />
        </Suspense>,
        document.body,
      )
    : null;
}
