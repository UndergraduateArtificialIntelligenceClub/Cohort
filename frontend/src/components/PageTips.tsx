import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import type { User } from "@supabase/supabase-js";
import { markTourSeen, skipTour, TOURS, tourPageOf, useTourDue, type TourPage, type TourStep } from "../lib/tour";
import { useDialog } from "../lib/useDialog";
import { useIsPhone } from "../lib/useIsPhone";

// The guided tour's tips (lib/tour.ts has what they say and who sees them): the first time a new account opens a
// tab, the page dims and a ring lights up one real button or section at a time, with a card next to it saying what
// it's for. Next, Back, "Got it" on the last one, and "Skip tour" (or Escape) to stop.
//
// It waits for the page to be ready: its code and data load after the tab opens, and the welcome cards or any
// other popup must be closed first, so a tip never lands on top of something else. A tip whose target isn't there
// (no deadlines yet, a section that's hidden) or is covered by something is skipped rather than pointing at
// nothing. Nothing on the page can be clicked while a tip is up; the card's buttons are the only way on.

const RING_PAD = 6;
const CARD_GAP = 12;
const EDGE = 12;
// How often to look for the page being ready, and how long to keep looking before trying again on the next visit
const POLL_MS = 400;
const GIVE_UP_MS = 20000;
// Parts of a page load at different times, so the tips start only once the same targets have been there for
// this many looks in a row. A part that adds a tip and loads late (the course library) also shows a
// [data-tour-loading] marker until it's in, since the tips can't know it's coming otherwise.
const SETTLED_LOOKS = 3;

export default function PageTips({ user }: { user: User }) {
  const { pathname } = useLocation();
  const page = tourPageOf(pathname);
  const due = useTourDue(user, page);
  if (!page || !due) return null;
  // Keyed on the page, so going to another tab starts that tab's tips fresh
  return <PageTour key={page} user={user} page={page} />;
}

// Waits for the page, then shows its tips
function PageTour({ user, page }: { user: User; page: TourPage }) {
  const [steps, setSteps] = useState<TourStep[] | null>(null);

  useEffect(() => {
    const started = Date.now();
    let found = "";
    let looks = 0;
    const timer = setInterval(() => {
      if (Date.now() - started > GIVE_UP_MS) return clearInterval(timer);
      // Still loading (placeholders up, or a part that's coming), somewhere else in the app, or something else is open
      const loading = document.querySelector(".skel, [data-tour-loading]");
      if (document.visibilityState !== "visible" || loading || popupOpen()) {
        looks = 0;
        return;
      }
      const ready = TOURS[page].filter((step) => findTarget(step.target));
      const now = ready.map((step) => step.target).join("\n");
      looks = ready.length > 0 && now === found ? looks + 1 : 1;
      found = now;
      if (ready.length === 0 || looks < SETTLED_LOOKS) return;
      clearInterval(timer);
      setSteps(ready);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [page]);

  if (!steps) return null;
  return <Tips steps={steps} onDone={() => markTourSeen(user, page)} onSkip={() => skipTour(user)} />;
}

function Tips({ steps, onDone, onSkip }: { steps: TourStep[]; onDone: () => void; onSkip: () => void }) {
  const [at, setAt] = useState(0);
  // Which way we're going, so a step that turns out to be missing is skipped in that direction
  const direction = useRef<1 | -1>(1);
  // The target's place on screen, and whether it's been checked as visible (so the card doesn't flash first)
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [ready, setReady] = useState(false);
  const target = useRef<Element | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 });
  const isPhone = useIsPhone();
  const titleId = useId();
  const bodyId = useId();
  const step = steps[at];
  const last = at === steps.length - 1;

  // Held in a ref, so the page re-rendering doesn't restart the step
  const done = useRef(onDone);
  useLayoutEffect(() => {
    done.current = onDone;
  });
  const { ref } = useDialog({ onEscape: () => done.current(), onBackdrop: () => {} });

  const go = useCallback(
    (next: number) => {
      direction.current = next < at ? -1 : 1;
      if (next >= steps.length) return done.current();
      setReady(false);
      setAt(Math.max(next, 0));
    },
    [at, steps.length],
  );

  // This step can't be shown: carry on the way we were going. Going back past the first, go forward instead, so
  // the tour never sits with nothing to show (the layer would block the page with no card to leave by).
  const skip = useCallback(() => {
    const next = at + direction.current;
    go(next < 0 ? at + 1 : next);
  }, [at, go]);

  // Each step: find its target, bring it into view, and check nothing is covering it before showing the tip
  useEffect(() => {
    const el = findTarget(step.target);
    // Gone since the tour started
    if (!el) return skip();
    target.current = el;
    const box = el.getBoundingClientRect();
    const inView = box.top >= EDGE && box.bottom <= window.innerHeight - EDGE;
    if (!inView) el.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    const check = setTimeout(
      () => {
        if (covered(el)) skip();
        else setReady(true);
      },
      inView ? 0 : 450,
    );
    return () => clearTimeout(check);
  }, [step, skip]);

  // Follow the target while it moves (a smooth scroll, the page settling, the window resizing)
  useEffect(() => {
    let frame = 0;
    let last = "";
    const follow = () => {
      const el = target.current;
      if (el?.isConnected) {
        const box = el.getBoundingClientRect();
        const key = `${box.left}|${box.top}|${box.width}|${box.height}`;
        if (key !== last) {
          last = key;
          setRect(box);
        }
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, []);

  // The card's size, to place it next to the target without running off the screen
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const { offsetWidth: width, offsetHeight: height } = el;
    setCardSize((size) => (size.width === width && size.height === height ? size : { width, height }));
  }, [at, ready, isPhone]);

  const ring: CSSProperties | undefined = rect
    ? {
        left: rect.left - RING_PAD,
        top: rect.top - RING_PAD,
        width: rect.width + RING_PAD * 2,
        height: rect.height + RING_PAD * 2,
      }
    : undefined;

  return createPortal(
    <div className="tour-layer">
      {/* Dims everything but the target, and takes every click so nothing changes under the tip */}
      <div className={`tour-ring${ready ? "" : " is-waiting"}`} style={ring} aria-hidden="true" />
      <div
        ref={(el) => {
          ref.current = el;
          card.current = el;
        }}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className={`tour-card${isPhone ? " is-docked" : ""}${ready && rect ? "" : " is-waiting"}`}
        style={rect ? placeCard(rect, cardSize, isPhone) : undefined}
      >
        <div key={at} className="tour-step">
          <p className="tour-count">
            Tip {at + 1} of {steps.length}
          </p>
          <h2 id={titleId} className="tour-title">
            {step.title}
          </h2>
          <p id={bodyId} className="tour-body">
            {step.body}
          </p>
        </div>
        <div className="tour-actions">
          {/* Stops the tips on every tab; "Replay the tour" in the account menu brings them back */}
          <button type="button" className="btn btn-quiet btn-sm" onClick={onSkip}>
            Skip tour
          </button>
          <span className="flex-1" />
          {at > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => go(at - 1)}>
              Back
            </button>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => go(at + 1)} autoFocus>
            {last ? "Got it" : "Next"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------- Helpers ----------

// The first element matching the selector that's actually on screen (not display: none, not in a popup's
// closing copy)
function findTarget(selector: string): Element | null {
  for (const el of document.querySelectorAll(selector)) {
    if (el.closest('[aria-hidden="true"], [inert], .tour-layer')) continue;
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
  }
  return null;
}

// Something else is open over the page: the welcome cards, a popup or sheet, a chat filling a phone's screen
function popupOpen(): boolean {
  for (const el of document.querySelectorAll('[aria-modal="true"], .chat-screen')) {
    if (!el.closest('[aria-hidden="true"], .is-leaving, .tour-layer')) return true;
  }
  return false;
}

// Is something else on top of the target's middle (a chat over the page on a phone, a sticky bar)?
function covered(el: Element): boolean {
  const box = el.getBoundingClientRect();
  const x = Math.min(Math.max(box.left + box.width / 2, 1), window.innerWidth - 1);
  const y = Math.min(Math.max(box.top + box.height / 2, 1), window.innerHeight - 1);
  const hit = document.elementsFromPoint(x, y).find((h) => !h.closest(".tour-layer"));
  return !!hit && !el.contains(hit) && !hit.contains(el);
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Computers: next to the target without covering it: under it if there's room, else above, else to its right or
// left (a tall column like Classmates' course spaces only has room beside it), lined up with it and kept on screen.
// With no room anywhere (a target nearly as big as the screen), wherever there's the most. Phones: docked to the top
// or bottom of the screen, whichever is away from the target, at full width.
function placeCard(rect: DOMRect, size: { width: number; height: number }, docked: boolean): CSSProperties {
  if (docked) {
    return rect.top + rect.height / 2 > window.innerHeight / 2
      ? { top: "calc(env(safe-area-inset-top) + 12px)" }
      : { bottom: "calc(env(safe-area-inset-bottom) + 12px)" };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const room = {
    below: vh - rect.bottom - RING_PAD - CARD_GAP - EDGE,
    above: rect.top - RING_PAD - CARD_GAP - EDGE,
    right: vw - rect.right - RING_PAD - CARD_GAP - EDGE,
    left: rect.left - RING_PAD - CARD_GAP - EDGE,
  };
  const centredX = rect.left + rect.width / 2 - size.width / 2;
  // Beside a target: level with its top, so the card reads next to where it starts
  const besideY = rect.top - RING_PAD;
  const places = {
    below: { top: rect.bottom + RING_PAD + CARD_GAP, left: centredX },
    above: { top: rect.top - RING_PAD - CARD_GAP - size.height, left: centredX },
    right: { top: besideY, left: rect.right + RING_PAD + CARD_GAP },
    left: { top: besideY, left: rect.left - RING_PAD - CARD_GAP - size.width },
  };
  const fits = {
    below: room.below >= size.height,
    above: room.above >= size.height,
    right: room.right >= size.width,
    left: room.left >= size.width,
  };
  const order = ["below", "above", "right", "left"] as const;
  // How much of the card a side has room for
  const share = (s: (typeof order)[number]) => room[s] / (s === "below" || s === "above" ? size.height : size.width);
  const side = order.find((s) => fits[s]) ?? order.reduce((best, s) => (share(s) > share(best) ? s : best));
  const { top, left } = places[side];
  return {
    top: Math.min(Math.max(top, EDGE), vh - size.height - EDGE),
    left: Math.min(Math.max(left, EDGE), vw - size.width - EDGE),
  };
}
