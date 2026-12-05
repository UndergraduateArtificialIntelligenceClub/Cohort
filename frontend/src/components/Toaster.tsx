import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { subscribeToasts, type Toast } from "../lib/toast";

// How long a toast stays up once its message shows. Longer when it has a button, so there's time to reach it.
const SHOW_MS = 2800;
const SHOW_WITH_ACTION_MS = 5000;

// How a toast comes in:
// - "full": the whole ring-and-check, for the first toast in a while.
// - "quick": the same circle, check and stretch squeezed into about 0.6s, when another toast left the screen less
//   than RECENT_MS ago. Ticking off a week's work one row at a time, the full 1.7s would make you wait every time.
// - "swap": a toast arrives while one is up (or still sliding away). The same pill stays: its check pulses, the old
//   message fades, the pill stretches or shrinks to the new one and the new message fades in. Never two pills.
type Arrival = "full" | "quick" | "swap";

// 20s after the last toast left. Ticking things off in a row is a few seconds per row, even with some scrolling and
// reading in between, so a run of ticks stays quick. A toast after a real pause is news again and gets the full one.
// Toasts stay up 3 to 5s, so this is roughly 25s from one toast's arrival to the next.
const RECENT_MS = 20_000;

// The full arrival: a circle in the ink color pops in; a lime ring draws inside it clockwise from the top; the ring
// fills with lime and a check draws on it; then the circle stretches to the right into the pill with the message,
// staying centred the whole time (the toaster is centred, so as the pill widens both its ends move out). Times in ms.
const FULL = {
  pop: { at: 0, ms: 220 },
  ring: { at: 120, ms: 500 }, // like the site: ease in and out
  fill: { at: 540, ms: 220 },
  check: { at: 660, ms: 380 }, // like the site: starts just before the fill ends, eases out
  grow: { at: 1080, ms: 420 },
  text: { at: 1500, ms: 240 }, // once the pill is full width, so the message never shows cut off ("Dentist do…")
};
// The quick arrival: the ring isn't drawn, it blooms out with the fill while the circle pops; then the check and stretch
const QUICK = {
  pop: { at: 0, ms: 180 },
  fill: { at: 50, ms: 200 },
  check: { at: 150, ms: 220 },
  grow: { at: 200, ms: 280 }, // full width by 480, while the message is still faint
  text: { at: 430, ms: 170 },
};
// Swapping the message in a pill that's already up
const SWAP = {
  settle: { at: 0, ms: 200 }, // whatever was mid-way (the pop, the check, a slide out) finishes from where it is
  pulse: { at: 0, ms: 320 },
  out: { at: 0, ms: 120 },
  width: { at: 0, ms: 300 },
  text: { at: 140, ms: 190 },
};
const INTRO_MS: Record<Arrival, number> = {
  full: FULL.text.at + FULL.text.ms,
  quick: QUICK.text.at + QUICK.text.ms,
  swap: SWAP.text.at + SWAP.text.ms,
};

const EASE_IN_OUT = "cubic-bezier(0.65, 0, 0.35, 1)";
const EASE_OUT = "cubic-bezier(0.33, 1, 0.68, 1)";
const EASE_POP = "cubic-bezier(0.34, 1.4, 0.64, 1)";
// Leaving: it speeds up as it slides up and out over the top of the screen
const LEAVE_MS = 340;
const EASE_IN = "cubic-bezier(0.55, 0, 0.75, 0.2)";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Draws lib/toast.ts, one at a time. Mounted once in App.tsx.
function Toaster() {
  const [shown, setShown] = useState<{ toast: Toast; arrival: Arrival } | null>(null);
  // Sliding up and out: set when its time is up, after Undo, or when what it says stops being true
  const [leaving, setLeaving] = useState(false);
  // Hovering or focusing it holds it on screen, so there's always time to reach Undo
  const [held, setHeld] = useState(false);
  // When the last toast finished leaving, to tell a run of toasts from the first one in a while
  const lastGone = useRef(-Infinity);

  useEffect(
    () =>
      subscribeToasts((event) => {
        if ("show" in event) {
          const recent = performance.now() - lastGone.current < RECENT_MS;
          setShown((up) => ({ toast: event.show, arrival: up ? "swap" : recent ? "quick" : "full" }));
          // One still sliding away comes back down with the new message
          setLeaving(false);
        } else {
          setShown((up) => {
            if (up?.toast.key === event.dismiss) setLeaving(true);
            return up;
          });
        }
      }),
    [],
  );

  useEffect(() => {
    if (!shown || held || leaving) return;
    const show = shown.toast.action ? SHOW_WITH_ACTION_MS : SHOW_MS;
    const timer = setTimeout(() => setLeaving(true), INTRO_MS[shown.arrival] + show);
    return () => clearTimeout(timer);
  }, [shown, held, leaving]);

  return (
    <div className="toaster" role="status" aria-live="polite">
      {/* Not keyed by toast: a new toast while one is up changes this same pill */}
      {shown && (
        <ToastPill
          toast={shown.toast}
          arrival={shown.arrival}
          leaving={leaving}
          onHold={setHeld}
          onAction={() => {
            shown.toast.action?.run();
            setLeaving(true);
          }}
          onGone={() => {
            lastGone.current = performance.now();
            setShown(null);
            setLeaving(false);
            setHeld(false);
          }}
        />
      )}
    </div>
  );
}

type PillProps = {
  toast: Toast;
  arrival: Arrival;
  leaving: boolean;
  onHold: (held: boolean) => void;
  onAction: () => void;
  onGone: () => void;
};

// The styles a toast's animations touch, read back mid-flight so a swap can carry on from wherever things are
const MOVING = ["opacity", "transform", "scale", "strokeDashoffset"] as const;
type Pose = Partial<Record<(typeof MOVING)[number], string>>;
const poseOf = (target: Element): Pose => {
  const style = getComputedStyle(target);
  return Object.fromEntries(MOVING.map((name) => [name, style[name]]));
};

function ToastPill({ toast, arrival, leaving, onHold, onAction, onGone }: PillProps) {
  const pill = useRef<HTMLDivElement>(null);
  // The pill's width once its stretch ends, and the stretch itself. By the time a swap runs, the new message is
  // already in the pill, so its old width has to come from here: the running stretch's current width, or this.
  const restWidth = useRef(0);
  const stretching = useRef<Animation | undefined>(undefined);
  // The latest onGone, read when the slide finishes (it's a new function on every render of the toaster)
  const gone = useRef(onGone);
  useLayoutEffect(() => {
    gone.current = onGone;
  });

  // The message being replaced, kept for the moment it takes to fade out. Set while rendering, when the toast changes
  // (React's pattern for state that follows a prop), so the old and new messages are in the very same frame.
  const [previous, setPrevious] = useState(toast);
  const [outgoing, setOutgoing] = useState<Toast | null>(null);
  if (previous.id !== toast.id) {
    setPrevious(toast);
    // With less motion the message is simply replaced
    setOutgoing(reducedMotion() ? null : previous);
  }
  // Both have the same button (Undo after Undo): the button stays where it is and only the words change
  const steadyAction = !!outgoing && !!toast.action && outgoing.action?.label === toast.action.label;

  // Leaving: slide straight up past the top of the screen, then it's removed. With less motion it just goes.
  useEffect(() => {
    const el = pill.current;
    if (!leaving || !el) return;
    if (reducedMotion()) {
      gone.current();
      return;
    }
    const out = el.getBoundingClientRect().bottom + 16;
    const slide = el.animate([{ transform: "translateY(0)" }, { transform: `translateY(-${out}px)` }], {
      duration: LEAVE_MS,
      easing: EASE_IN,
      fill: "forwards",
    });
    slide.onfinish = () => gone.current();
    return () => slide.cancel();
  }, [leaving]);

  // Before the first paint of each toast, so nothing flashes at its final size: play its arrival
  useLayoutEffect(() => {
    const el = pill.current;
    if (!el) return;
    const part = (selector: string) => el.querySelector<SVGElement | HTMLElement>(selector);
    const mark = part(".toast-mark");
    const ring = part(".toast-ring");
    const fill = part(".toast-fill");
    const check = part(".toast-check");
    const body = part(".toast-body:not(.toast-outgoing)");
    const text = part(".toast-body:not(.toast-outgoing) .toast-text");
    const leaver = part(".toast-outgoing");
    const parts = [el, mark, ring, fill, check, body, text].filter((p): p is SVGElement | HTMLElement => !!p);

    if (reducedMotion()) {
      el.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
      return;
    }

    // Where everything is right now (mid-pop, mid-check, mid-slide out, or at rest), and how wide the pill looks,
    // before stopping what's running. Then measure how wide the new message wants it.
    const poses = new Map(parts.map((p) => [p, poseOf(p)]));
    const fromWidth = stretching.current?.playState === "running" ? el.offsetWidth : restWidth.current;
    el.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
    const width = el.offsetWidth;
    restWidth.current = width;
    // Layout height, which a running pop-in's scale doesn't change
    const circle = el.offsetHeight;

    const play = (target: Element | null, frames: Keyframe[], { at, ms }: { at: number; ms: number }, easing: string) =>
      target?.animate(frames, { delay: at, duration: ms, easing, fill: "backwards" });
    // Hidden for the first instant: an undrawn stroke can still leave a speck where it starts
    const draw = [{ strokeDashoffset: 1, opacity: 0 }, { opacity: 1, offset: 0.04 }, { strokeDashoffset: 0, opacity: 1 }];
    const popIn = [{ transform: "translateY(-12px) scale(0.6)", opacity: 0 }, { transform: "none", opacity: 1 }];
    const stretch = [{ width: `${circle}px` }, { width: `${width}px` }];
    const fadeIn = [{ opacity: 0 }, { opacity: 1 }];

    if (arrival === "full") {
      play(el, popIn, FULL.pop, EASE_POP);
      play(ring, draw, FULL.ring, EASE_IN_OUT);
      play(fill, [{ scale: 0 }, { scale: 1 }], FULL.fill, EASE_OUT);
      play(check, draw, FULL.check, EASE_OUT);
      // From a circle (as wide as it is tall) out to the full pill
      stretching.current = play(el, stretch, FULL.grow, EASE_OUT);
      play(body, fadeIn, FULL.text, EASE_OUT);
    } else if (arrival === "quick") {
      play(el, popIn, QUICK.pop, EASE_POP);
      // The ring and fill bloom out together, so it's lime with a lime edge as in the full version
      play(ring, [{ scale: 0 }, { scale: 1 }], QUICK.fill, EASE_OUT);
      play(fill, [{ scale: 0 }, { scale: 1 }], QUICK.fill, EASE_OUT);
      play(check, draw, QUICK.check, EASE_OUT);
      stretching.current = play(el, stretch, QUICK.grow, EASE_OUT);
      play(body, fadeIn, QUICK.text, EASE_OUT);
    } else {
      // What fades in: just the words when the button stays, else the message with its button
      const incoming = steadyAction ? text : body;
      // Anything caught mid-way glides to rest from where it was (a pill sliding away comes back down)
      for (const [target, before] of poses) {
        if (target === incoming || target === text) continue;
        const after = poseOf(target);
        const from: Keyframe = {};
        const to: Keyframe = {};
        for (const name of MOVING) {
          if (before[name] === after[name]) continue;
          from[name] = before[name];
          to[name] = after[name] === "none" && name === "scale" ? "1" : after[name];
        }
        if (Object.keys(from).length) play(target, [from, to], SWAP.settle, EASE_OUT);
      }
      // A small press of the check: another one done
      play(mark, [{ scale: 1 }, { scale: 0.82, offset: 0.35 }, { scale: 1 }], SWAP.pulse, EASE_OUT);
      // The old message fades from however far it had faded in; the pill goes from its width to the new one
      const opacityOf = (target: SVGElement | HTMLElement | null) => Number((target && poses.get(target)?.opacity) ?? 1);
      const shownOpacity = opacityOf(body) * opacityOf(text);
      // Held at 0 once faded ("both"), so it can't show again for a frame before it's removed
      const fade = leaver?.animate([{ opacity: shownOpacity }, { opacity: 0 }], {
        duration: SWAP.out.ms,
        easing: EASE_OUT,
        fill: "both",
      });
      if (fade) fade.onfinish = () => setOutgoing(null);
      stretching.current = play(el, [{ width: `${fromWidth}px` }, { width: `${width}px` }], SWAP.width, EASE_OUT);
      play(incoming, fadeIn, SWAP.text, EASE_OUT);
    }
    // Runs once per toast; `outgoing` and `arrival` change together with it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast.id]);

  return (
    <div
      ref={pill}
      className={`toast${leaving ? " is-leaving" : ""}`}
      onPointerEnter={() => onHold(true)}
      onPointerLeave={() => onHold(false)}
      onFocus={() => onHold(true)}
      onBlur={() => onHold(false)}
    >
      {/* The ring sits a little inside the pill's own circle; pathLength 1 lets the draw run from 1 to 0 */}
      <svg className="toast-mark" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
        <circle className="toast-fill" cx="16" cy="16" r="13.5" />
        <circle className="toast-ring" cx="16" cy="16" r="13.5" pathLength={1} />
        <path className="toast-check" d="M10.2 16.6l3.9 3.8 7.7-8" pathLength={1} />
      </svg>
      <span className="toast-body">
        <span className="toast-text">{toast.text}</span>
        {toast.action && (
          <button type="button" className="toast-action" onClick={onAction}>
            {toast.action.label}
          </button>
        )}
      </span>
      {/* The replaced message, on top of the new one while it fades; only for looking at */}
      {outgoing && (
        <span className="toast-body toast-outgoing" aria-hidden="true" inert>
          <span className="toast-text">{outgoing.text}</span>
          {outgoing.action && !steadyAction && <span className="toast-action">{outgoing.action.label}</span>}
        </span>
      )}
    </div>
  );
}

export default Toaster;
