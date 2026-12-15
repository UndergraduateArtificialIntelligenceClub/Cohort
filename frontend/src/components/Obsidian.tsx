import { Suspense, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lazyDecoration } from "../lib/lazyPage";

// The Obsidian theme's crystal (ObsidianSky.tsx), put on the page while Obsidian is the theme. Its code is a
// separate file fetched the first time Obsidian goes on, so it costs only the people wearing it (like BatFlock.tsx).
const ObsidianSky = lazyDecoration(() => import("./ObsidianSky"));

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isObsidian = () => document.documentElement.dataset.skin === "obsidian";

// Already wearing it (index.html's script put it on): start fetching now, alongside the app's first render
if (isObsidian()) void import("./ObsidianSky").catch(() => {}); // lazyDecoration says so if it really fails

export default function Obsidian() {
  const on = useSyncExternalStore(subscribe, isObsidian);
  return on
    ? createPortal(
        <Suspense fallback={null}>
          <ObsidianSky />
        </Suspense>,
        document.body,
      )
    : null;
}
