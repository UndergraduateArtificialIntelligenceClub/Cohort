import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

// The Stardust theme's glitter catching the light as you move (lib/shop.ts, :root[data-skin="stardust"] in index.css).
// Like a blue aventurine dial or a frosted black case, different flecks flash at different angles: three layers of
// flecks (frontend/scripts/make-stardust.py) fade in and out of step as the mouse moves, the page or a chat scrolls,
// or an Android phone tilts (iPhones only report tilt after a permission prompt, and we don't add prompts, so there
// scrolling does it). A soft sheen slides across the page and a highlight runs around the nav's rim, like light on a
// polished bevel.
//
// It's the one theme that moves outside a .looks-live area, so it's built to cost almost nothing: each layer is
// drawn once, and moving only changes their opacity and transform, which the graphics card does without repainting
// the page. Nothing runs while you're still, and Reduce motion keeps it still.

const LAYERS = 3;
// How far the light turns per pixel scrolled, and across the width of the screen for the mouse
const PER_PX = 0.0045;
const ACROSS = Math.PI * 1.6;

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin"] });
  return () => watch.disconnect();
}

const isStardust = () => document.documentElement.dataset.skin === "stardust";

export default function StardustShine() {
  const on = useSyncExternalStore(subscribe, isStardust);
  return on ? createPortal(<Sky />, document.body) : null;
}

function Sky() {
  useEffect(() => {
    const sky = document.querySelector<HTMLElement>(".stardust-sky");
    if (!sky) return;
    const sparks = [...sky.querySelectorAll<HTMLElement>(".sd-spark")];
    const sheen = sky.querySelector<HTMLElement>(".sd-sheen");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");

    // The light's angle: where the moves want it (target) and where it's drawn (now), eased toward it
    let target = 0.6;
    let now = target;
    let frame = 0;

    const draw = () => {
      sparks.forEach((el, i) => {
        // Each layer peaks at a different angle, so as the light turns one set of flecks fades out as the next one
        // flashes. Never fully off: a still page still glitters.
        const facing = Math.max(0, Math.cos(now - (i * 2 * Math.PI) / LAYERS));
        el.style.opacity = (0.22 + 0.78 * facing ** 3).toFixed(3);
        // A hair of parallax, so the flecks seem to sit at different depths
        const drift = Math.sin(now + i) * (2 + i * 1.5);
        el.style.transform = `translate3d(${drift.toFixed(2)}px, ${(drift * 0.6).toFixed(2)}px, 0)`;
      });
      if (sheen) sheen.style.transform = `translate3d(${(Math.sin(now * 0.5) * 32).toFixed(2)}vw, 0, 0)`;
      // The nav's rim (its ::after in index.css): only those two elements repaint, and only their 1px edge shows it
      const rim = `${((now * 180) / Math.PI) % 360}deg`;
      for (const el of document.querySelectorAll<HTMLElement>(".nav, .bottom-tabs")) el.style.setProperty("--sd-glint", rim);
    };

    const tick = () => {
      now += (target - now) * 0.14;
      draw();
      frame = Math.abs(target - now) > 0.002 ? requestAnimationFrame(tick) : 0;
    };
    const turn = (to: number) => {
      if (still.matches) return;
      target = to;
      if (!frame) frame = requestAnimationFrame(tick);
    };

    // Mouse: the light follows across the screen. Touch moves come through as scrolling instead.
    let pointerBase = 0;
    const onPointer = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const across = (e.clientX / window.innerWidth) * ACROSS + (e.clientY / window.innerHeight) * ACROSS * 0.45;
      turn(pointerBase + across);
    };

    // Scrolling anything (the page, a chat, the planner): how far it moved, in either direction, turns the light on
    const lastTop = new WeakMap<EventTarget, number>();
    const onScroll = (e: Event) => {
      const box = e.target === document ? document.scrollingElement : (e.target as Element);
      if (!box) return;
      const top = box.scrollTop;
      const before = lastTop.get(box) ?? top;
      lastTop.set(box, top);
      const moved = (top - before) * PER_PX;
      pointerBase += moved;
      turn(target + moved);
    };

    // Tilt (Android): the phone's lean is the light's angle
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      turn(pointerBase + e.gamma * 0.05 + e.beta * 0.035);
    };

    draw();
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("deviceorientation", onTilt, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("deviceorientation", onTilt);
      for (const el of document.querySelectorAll<HTMLElement>(".nav, .bottom-tabs")) el.style.removeProperty("--sd-glint");
    };
  }, []);

  return (
    <div className="stardust-sky" aria-hidden="true">
      <i className="sd-spark sd-a" />
      <i className="sd-spark sd-b" />
      <i className="sd-spark sd-c" />
      <i className="sd-sheen" />
      <i className="sd-veil" />
    </div>
  );
}
