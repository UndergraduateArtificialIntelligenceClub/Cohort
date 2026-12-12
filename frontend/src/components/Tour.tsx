import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import type { User } from "@supabase/supabase-js";
import { reloadMe, unnamed, useMe } from "../lib/avatar";
import { openCoins } from "../lib/coinsSheet";
import { MAX_DISPLAY_NAME, cleanName, nameProblem } from "../lib/displayName";
import { supabase, supabaseConfigured } from "../lib/supabase";
import { goToStep, stopTour, TOUR, useTour, type TourStep } from "../lib/tour";
import { markWelcomed } from "../lib/welcome";
import { useDialog } from "../lib/useDialog";
import { useIsPhone } from "../lib/useIsPhone";

// The guided tour (lib/tour.ts has the steps). It goes to each step's page itself, dims it, and lights up the one
// thing on it, with a card at the top or bottom of the screen, whichever is away from it. The card shows the moment
// a step starts; the light lands as soon as what it points at is on the page and has stopped moving, so a page
// that's still loading other parts never holds it up. Next, Back, Skip (or Escape) to stop. The last card sends a
// new account to its first upload, or to its quests.
//
// Kept light on purpose, because it runs over everything, theme effects included: the dimming is four plain panels
// around the lit part, moved only with transforms, so moving the light never repaints the screen, and where the lit
// part is gets checked on scroll and resize, not every frame.

const PAD = 6; // Room around the lit part
const POLL_MS = 120; // How often to look for a step's target
const SETTLE_LOOKS = 4; // Looks in a row with nothing loading before an optional step's target counts as missing
const SETTLE_MS = 800; // How long the light follows its target every frame, while the page slides in and settles
const GIVE_UP_MS = 6000; // How long to keep looking for a target before leaving the card on its own
const TOP_BAR = 96; // Room for the sticky top bar when scrolling a tall target's top into view

// Where the lit part is, and for which step. It never slides between targets: mid-slide the panels' edges land on
// fractions of a pixel and show as faint lines, so it opens where it goes and the ring fades in.
type Hole = { at: number; x: number; y: number; w: number; h: number };

export default function Tour({ user }: { user: User }) {
  const tour = useTour();
  if (!tour) return null;
  return <TourRun user={user} at={tour.step} />;
}

function TourRun({ user, at }: { user: User; at: number }) {
  const navigate = useNavigate();
  const step = TOUR[at];
  const last = at === TOUR.length - 1;
  const isPhone = useIsPhone();
  const titleId = useId();
  const bodyId = useId();
  const card = useRef<HTMLDivElement>(null);
  // Which way we're going, so an optional step that isn't there is skipped in that direction
  const direction = useRef<1 | -1>(1);
  // What's lit up and where it is on screen, each kept with its step, so a new step starts with nothing lit (the
  // whole page dimmed) without resetting anything
  const [found, setFound] = useState<{ at: number; el: Element } | null>(null);
  const [lit, setLit] = useState<Hole | null>(null);
  const target = found?.at === at ? found.el : null;
  const hole = lit?.at === at ? lit : null;
  // Something else is open (the account menu, search): stand aside until it closes
  const [paused, setPaused] = useState(false);
  const [view, setView] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [cardHeight, setCardHeight] = useState(0);

  // Email signups have no first name, so classmates would see "Classmate": the Classmates step asks for one
  const me = useMe();
  const askName = !!step.askName && !!me && unnamed(me) && supabaseConfigured;
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [saving, setSaving] = useState(false);

  const finish = useCallback(
    (to?: string) => {
      stopTour();
      markWelcomed(user);
      if (to) navigate(to);
    },
    [user, navigate],
  );

  const go = useCallback(
    (next: number) => {
      direction.current = next < at ? -1 : 1;
      if (next >= TOUR.length) return finish();
      goToStep(Math.max(next, 0));
    },
    [at, finish],
  );

  // An optional step that isn't there: on the way we were going. Back past the first goes forward instead.
  // In a ref, so the step's search below doesn't restart when this changes.
  const skip = useRef(() => {});
  useLayoutEffect(() => {
    skip.current = () => {
      const next = at + direction.current;
      go(next < 0 ? at + 1 : next);
    };
  });

  const { ref } = useDialog({ onEscape: () => finish(), onBackdrop: () => {} });

  // Each step: go to its page, then look for its target. Lit the moment it's there; the light follows it while the
  // page slides in and settles (below)
  useEffect(() => {
    if (step.to && window.location.pathname !== step.to) navigate(step.to);
    let started = Date.now();
    let quiet = 0;
    const timer = setInterval(() => {
      const blocked = popupOpen();
      setPaused(blocked);
      if (blocked) {
        // Its time doesn't count
        started = Date.now();
        return;
      }
      if (step.to && window.location.pathname !== step.to) return;
      const el = findStepTarget(step);
      if (el) {
        clearInterval(timer);
        setFound({ at, el });
        return;
      }
      quiet = document.querySelector(".skel, [data-tour-loading]") ? 0 : quiet + 1;
      // An optional step is skipped once the page has finished loading without it. Any other step keeps looking
      // for a while, with its card up on its own.
      if (step.optional && quiet >= SETTLE_LOOKS) {
        clearInterval(timer);
        skip.current();
      } else if (Date.now() - started > GIVE_UP_MS) {
        clearInterval(timer);
        if (step.optional) skip.current();
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [at, step, navigate]);

  // Once found: bring it into view, then keep the light on it. Every frame while its page slides in and settles,
  // then only when something happens (a scroll, a resize, the page changing size as a part above it loads)
  useEffect(() => {
    if (!target) return;
    let el = target;
    const box = el.getBoundingClientRect();
    const behavior: ScrollBehavior = reducedMotion() ? "auto" : "smooth";
    // Taller than most of the screen (the calendar, the shop): its top in view below the top bar, not its middle
    const tall = box.height > window.innerHeight * 0.6;
    const inView = tall
      ? box.top >= TOP_BAR && box.top <= window.innerHeight * 0.4
      : box.top >= 8 && box.bottom <= window.innerHeight - 8;
    if (!inView && tall) window.scrollTo({ top: window.scrollY + box.top - TOP_BAR, behavior });
    else if (!inView) el.scrollIntoView({ block: "center", behavior });

    const began = performance.now();
    let frame = 0;
    const measure = () => {
      frame = 0;
      // Redrawn by its page (the coin pill is, each time coins come in): find it again
      if (!el.isConnected) {
        const again = findStepTarget(step);
        if (!again) return;
        el = again;
        observer.disconnect();
        observer.observe(el);
      }
      const b = el.getBoundingClientRect();
      const next = {
        at,
        x: Math.round(b.left - PAD),
        y: Math.round(b.top - PAD),
        w: Math.round(b.width + PAD * 2),
        h: Math.round(b.height + PAD * 2),
      };
      setLit((h) =>
        h && h.at === at && h.x === next.x && h.y === next.y && h.w === next.w && h.h === next.h ? h : next,
      );
      setView((v) =>
        v.w === window.innerWidth && v.h === window.innerHeight ? v : { w: window.innerWidth, h: window.innerHeight },
      );
    };
    // At most once a frame, and only when something happened
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    let settling = 0;
    const settle = () => {
      measure();
      if (performance.now() - began < SETTLE_MS) settling = requestAnimationFrame(settle);
    };
    const observer = new ResizeObserver(soon);
    observer.observe(el);
    // The page growing or shrinking moves what's under it
    const page = new ResizeObserver(soon);
    page.observe(document.body);
    // Capture, so a column that scrolls on its own (Classmates' chats) counts too
    window.addEventListener("scroll", soon, { capture: true, passive: true });
    window.addEventListener("resize", soon);
    // Something above it changing size moves it without a scroll or a resize
    const slow = setInterval(soon, 400);
    settling = requestAnimationFrame(settle);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settling);
      observer.disconnect();
      page.disconnect();
      window.removeEventListener("scroll", soon, { capture: true });
      window.removeEventListener("resize", soon);
      clearInterval(slow);
    };
  }, [target, step, at]);

  // Keep the dimming right when the window changes size with nothing lit up
  useEffect(() => {
    const onResize = () => setView({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // The card's height, to tell whether it fits above or below the lit part
  useLayoutEffect(() => {
    const el = card.current;
    if (el) setCardHeight(el.offsetHeight);
  }, [at, askName, nameError, isPhone]);

  // Focus the name field or the main button on each card, so Enter goes on
  useEffect(() => {
    if (!paused) card.current?.querySelector<HTMLElement>("[data-tour-focus]")?.focus();
  }, [at, paused, askName]);

  // Next, saving the name first if one was typed. Saved as the account's full_name, where Google puts its name and
  // where study_buddy_first_name() looks, so it isn't a display name and doesn't start the once-a-week limit.
  async function next(e?: FormEvent) {
    e?.preventDefault();
    if (saving) return;
    const clean = cleanName(name);
    if (askName && clean) {
      const problem = nameProblem(clean);
      if (problem) return setNameError(problem);
      setSaving(true);
      const { error } = await supabase.auth.updateUser({ data: { full_name: clean } });
      setSaving(false);
      if (error) return setNameError("Couldn't save your name. Try again, or leave it for now.");
      reloadMe();
    }
    go(at + 1);
  }

  // The dimming: four plain panels around the lit part, moved with transforms (the two beside it also take its
  // height; stretching a thin one with a transform blurs its edges into a visible line). With nothing lit, a hole of no size in the middle, so the panels cover everything.
  const { w: vw, h: vh } = view;
  const hx = hole ? Math.max(hole.x, 0) : vw / 2;
  const hy = hole ? Math.max(hole.y, 0) : vh / 2;
  const hw = hole ? Math.max(Math.min(hole.x + hole.w, vw) - hx, 0) : 0;
  const hh = hole ? Math.max(Math.min(hole.y + hole.h, vh) - hy, 0) : 0;
  const panels: CSSProperties[] = [
    { width: vw, height: vh, transform: `translate3d(0, ${hy - vh}px, 0)` },
    { width: vw, height: vh, transform: `translate3d(0, ${hy + hh}px, 0)` },
    { width: vw, height: hh, transform: `translate3d(${hx - vw}px, ${hy}px, 0)` },
    { width: vw, height: hh, transform: `translate3d(${hx + hw}px, ${hy}px, 0)` },
  ];
  const ring: CSSProperties | undefined = hole
    ? { width: hole.w, height: hole.h, transform: `translate3d(${hole.x}px, ${hole.y}px, 0)` }
    : undefined;

  // The card goes where there's room: below the lit part, else above it, else at the bottom over it
  const gap = 12;
  const room = { above: hole ? hole.y - gap : vh, below: hole ? vh - (hole.y + hole.h) - gap : vh };
  const atTop = !!hole && room.below < cardHeight + gap && room.above > room.below;

  return createPortal(
    <div className={`tour-layer${paused ? " is-paused" : ""}`}>
      {/* Takes every click, so nothing on the page changes under the card */}
      <div className="tour-block" />
      {panels.map((style, i) => (
        <div key={i} className="tour-dim" style={style} aria-hidden="true" />
      ))}
      <div className={`tour-ring${hole ? "" : " is-hidden"}`} style={ring} aria-hidden="true" />
      <div
        ref={(el) => {
          ref.current = el;
          card.current = el;
        }}
        tabIndex={-1}
        role="dialog"
        aria-modal={!paused}
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className={`tour-card${atTop ? " is-top" : ""}${isPhone ? " is-phone" : ""}`}
      >
        {/* A form so Enter in the name field goes on, like Next */}
        <form onSubmit={next}>
          <div key={at} className="tour-step">
            <p className="tour-count">
              {at + 1} of {TOUR.length}
            </p>
            <h2 id={titleId} className="tour-title">
              {step.title}
            </h2>
            <p id={bodyId} className="tour-body">
              {step.body}
            </p>
            {askName && (
              <label className="tour-name">
                What should classmates call you?
                <input
                  className="input"
                  value={name}
                  maxLength={MAX_DISPLAY_NAME + 10}
                  placeholder="Your first name"
                  autoComplete="given-name"
                  data-tour-focus
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameError("");
                  }}
                />
                <span className={`tour-name-note${nameError ? " is-error" : ""}`} aria-live="polite">
                  {nameError || "Optional. Until you add one, they see “Classmate”."}
                </span>
              </label>
            )}
          </div>
          <div className="tour-actions">
            {last ? (
              <>
                <button type="button" className="btn btn-sm" onClick={() => go(at - 1)}>
                  Back
                </button>
                <span className="flex-1" />
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => {
                    finish();
                    openCoins("quests");
                  }}
                >
                  See my quests
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => finish("/upload")}
                  data-tour-focus
                >
                  Add my first course
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => finish()}>
                  Skip
                </button>
                <span className="flex-1" />
                {at > 0 && (
                  <button type="button" className="btn btn-sm" onClick={() => go(at - 1)}>
                    Back
                  </button>
                )}
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={saving}
                  data-tour-focus={!askName || undefined}
                >
                  {saving && <span className="spinner" aria-hidden="true" />}
                  Next
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

// ---------- Helpers ----------

function findStepTarget(step: TourStep): Element | null {
  return findTarget(step.target) ?? (step.fallback ? findTarget(step.fallback) : null);
}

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

// Something else is open over the page: the welcome card, a popup or sheet, a chat filling a phone's screen
function popupOpen(): boolean {
  for (const el of document.querySelectorAll('[aria-modal="true"], .chat-screen')) {
    if (!el.closest('[aria-hidden="true"], .is-leaving, .tour-layer')) return true;
  }
  return false;
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
