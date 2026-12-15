import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The Sincerely theme's water (SincerelySky.tsx), put on the page while Sincerely is the theme. Its code is a
// separate file fetched the first time Sincerely goes on, so it costs only the people wearing it (like BatFlock.tsx).
const SincerelySky = lazyDecoration(() => import("./SincerelySky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isSincerely = () => document.documentElement.dataset.skin === "sincerely";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isSincerely()) void import("./SincerelySky").catch(() => {}); // lazyDecoration says so if it really fails

export default function Sincerely() {
  const on = useSyncExternalStore(subscribe, isSincerely);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <SincerelySky />
        </Suspense>,
        document.body,
      )
    : null;
}
