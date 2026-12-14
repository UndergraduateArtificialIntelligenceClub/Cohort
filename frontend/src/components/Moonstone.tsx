import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The Moonstone theme's crystal (MoonstoneSky.tsx), put on the page while Moonstone is the theme. Its code is a
// separate file fetched the first time Moonstone goes on, so it costs only the people wearing it (like BatFlock.tsx).
const MoonstoneSky = lazyDecoration(() => import("./MoonstoneSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isMoonstone = () => document.documentElement.dataset.skin === "moonstone";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isMoonstone()) void import("./MoonstoneSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function Moonstone() {
  const on = useSyncExternalStore(subscribe, isMoonstone);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <MoonstoneSky />
        </Suspense>,
        document.body,
      )
    : null;
}
