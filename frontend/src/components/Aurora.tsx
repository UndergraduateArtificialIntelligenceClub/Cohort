import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The Aurora theme's northern lights (AuroraSky.tsx), put on the page while Aurora is the theme. Its code is a
// separate file fetched the first time Aurora goes on, so it costs only the people wearing it (like BatFlock.tsx).
const AuroraSky = lazyDecoration(() => import("./AuroraSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isAurora = () => document.documentElement.dataset.skin === "aurora";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isAurora()) void import("./AuroraSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function Aurora() {
  const on = useSyncExternalStore(subscribe, isAurora);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <AuroraSky />
        </Suspense>,
        document.body,
      )
    : null;
}
