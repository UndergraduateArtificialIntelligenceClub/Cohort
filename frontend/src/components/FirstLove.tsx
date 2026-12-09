import { lazy, Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

// The First Love themes' moving water (FirstLoveSky.tsx), put on the page while First Love or First Love Dusk is the
// theme. Its code is a separate file fetched the first time one of them goes on, so it costs only the people wearing
// it (like BatFlock.tsx). Switching between the two keeps the same water and lets the light glide from one to the
// other.
const FirstLoveSky = lazy(() => import("./FirstLoveSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

// "light", "dark", or "" when neither is on
const version = () => {
  const skin = document.documentElement.dataset.skin;
  return skin === "firstlove" ? "light" : skin === "firstlove-dusk" ? "dark" : "";
};

// Already wearing one (index.html's script put it on): start fetching now, alongside the app's first render
if (version()) void import("./FirstLoveSky");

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
