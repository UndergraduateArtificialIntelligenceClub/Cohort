import { myConfetti } from "./shop";

// Confetti for big ticks (components/DoneToast.tsx), the shop's Try on confetti, and finishing the starter quests.
//
// Each piece is animated with the Web Animations API using plain numbers worked out here (a throw, gravity, a little
// air drag and a paper flutter), only on transform and opacity. The old version used CSS keyframes built from
// var(), which browsers (Safari especially) can't hand to the GPU, so it ran on the main thread right when a tick
// re-draws the calendar and saves, and looked choppy. These run on the compositor, so they stay smooth even then.

type Options = {
  // A shop confetti's shape (Item.text). Defaults to the one the person is wearing, or paper bits.
  glyph?: string | null;
  count?: number;
};

const STEPS = 20;

// Colors for confetti that isn't about one course (claiming a quest, trying confetti on in the shop): the
// colorblind-safe set the course palette starts from
export const CONFETTI_COLORS = ["#e69f00", "#17734f", "#0072b2", "#cc79a7"];
// The secret badge's colors
export const AURA_COLORS = ["#f7d27a", "#ff7ad9", "#8f7bff", "#5ee7ff"];

// Sent with every burst, for a theme that joins in (Storm calls a lightning bolt down onto it, components/StormSky.tsx)
export const BURST_EVENT = "cohort:burst";
export type BurstDetail = { x: number; y: number };

let layer: HTMLDivElement | null = null;

function getLayer(): HTMLDivElement {
  if (layer && layer.isConnected) return layer;
  layer = document.createElement("div");
  layer.className = "confetti-layer";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  return layer;
}

export function burstConfetti(x: number, y: number, colors: string[], options: Options = {}) {
  if (typeof window === "undefined" || colors.length === 0) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const glyph = options.glyph === undefined ? (myConfetti()?.text ?? null) : options.glyph;
  const count = options.count ?? 26;
  const root = getLayer();
  window.dispatchEvent(new CustomEvent<BurstDetail>(BURST_EVENT, { detail: { x, y } }));

  for (let i = 0; i < count; i++) {
    const piece = document.createElement("i");
    piece.className = glyph ? "confetti-piece is-glyph" : "confetti-piece";
    const color = colors[i % colors.length];
    // Course colors get the same lift the calendar gives them, so they read in dark mode too
    const tinted = `color-mix(in oklch, ${color}, var(--course-mix) var(--course-lift))`;
    if (glyph) {
      piece.textContent = glyph;
      piece.style.color = tinted;
      piece.style.fontSize = `${13 + (i % 3) * 3}px`;
    } else {
      piece.style.background = tinted;
      if (i % 3 === 0) piece.style.borderRadius = "50%";
    }
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    root.appendChild(piece);

    // Thrown up and out in a fan, each a little different
    const spread = Math.PI * (0.12 + 0.76 * ((i + Math.random() * 0.8) / count));
    const speed = 650 + Math.random() * 380; // px/s, a quick burst
    const vx = Math.cos(spread) * speed * 1.1;
    const vy = -Math.sin(spread) * speed;
    // Air drag on both ways and gentle gravity: up fast, then a slow drift down like paper (falls at g/k at most)
    const k = 2.8 + Math.random() * 0.8;
    const g = 720;
    const duration = 1700 + Math.random() * 600;
    const spin = (Math.random() < 0.5 ? -1 : 1) * (300 + Math.random() * 500);
    const flutter = 3 + Math.random() * 4; // flips a second, for the paper look
    const sway = 6 + Math.random() * 10; // px side to side while it falls

    const frames: Keyframe[] = [];
    for (let s = 0; s <= STEPS; s++) {
      const p = s / STEPS;
      const t = (p * duration) / 1000;
      const fade = 1 - Math.exp(-k * t);
      const dx = (vx * fade) / k + Math.sin(t * 5 + i) * sway * Math.min(1, t * 2);
      const dy = (g / k) * t + ((vy - g / k) * fade) / k;
      const flip = glyph ? 1 : Math.cos(t * flutter * Math.PI);
      frames.push({
        transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) rotate(${(spin * p).toFixed(0)}deg) scaleY(${flip.toFixed(2)})`,
        opacity: p < 0.7 ? 1 : Math.max(0, 1 - (p - 0.7) / 0.3),
        offset: p,
      });
    }
    // Starts small and grows in the first moment, so it doesn't pop into being
    frames[0].transform = `translate3d(0px, 0px, 0) rotate(0deg) scaleY(0.4)`;
    const animation = piece.animate(frames, {
      duration,
      delay: Math.random() * 60,
      easing: "linear",
      fill: "both",
    });
    animation.onfinish = () => piece.remove();
    animation.oncancel = () => piece.remove();
  }
}

// From the middle of an element, a little above it
export function burstFrom(el: Element | null, colors: string[], options?: Options) {
  if (!el) return;
  const box = el.getBoundingClientRect();
  burstConfetti(box.left + box.width / 2, box.top + box.height / 3, colors, options);
}
