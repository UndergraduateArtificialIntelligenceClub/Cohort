import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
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
// a step starts and the light lands as soon as what it points at is on the page, so a page still loading other
// parts never holds it up. Next, Back, Skip (or Escape) to stop. The last card sends a new account to its first
// upload, or to its quests.
//
// Smooth on purpose, because it runs over everything, theme effects included. The dimming is one layer with a
// rounded hole cut out of it (clip-path), so there are no seams. The hole glides from one target to the next on the
// same page, and fades closed and open again around the new target when the page changes (createSpot below, which
// draws straight onto the layer, never through React). The card slides between the top and bottom of
// the screen instead of jumping. Where the target is gets checked every frame only while its page settles, then on
// scroll and resize.

const PAD = 6; // Room around the lit part
const RADIUS = 10; // The hole's corners, the same as the ring's
const POLL_MS = 100; // How often to look for a step's target
const SETTLE_LOOKS = 4; // Looks in a row with nothing loading before an optional step's target counts as missing
const SETTLE_MS = 900; // How long the light follows its target every frame, while the page slides in and settles
const GIVE_UP_MS = 6000; // How long to keep looking for a target before leaving the card on its own
const GLIDE_MS = 380; // The hole moving to a new target on the same page
const CLOSE_MS = 220; // The hole filling in, the same as .tour-cover's fade (finished a little after, to be sure)
const TOP_BAR = 96; // Room for the sticky top bar when scrolling a tall target's top into view
const GAP = 12; // Between the lit part and the card

type Rect = { x: number; y: number; w: number; h: number };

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
  const dim = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const spot = useRef<Spot | null>(null);
  // Which way we're going, so an optional step that isn't there is skipped in that direction
  const direction = useRef<1 | -1>(1);
  // What's lit up, kept with its step, so a new step starts with nothing found without resetting anything
  const [found, setFound] = useState<{ at: number; el: Element } | null>(null);
  const target = found?.at === at ? found.el : null;
  // The card at the top of the screen, because the lit part is down where it would go
  const [atTop, setAtTop] = useState(false);
  // Its first place is known, so it fades in there rather than sliding from the bottom as the tour opens
  const [placed, setPlaced] = useState(false);
  const placing = useRef(false);
  const place = useCallback(() => {
    if (placing.current) return;
    placing.current = true;
    // A frame after the top or bottom is decided, so it fades in already there
    requestAnimationFrame(() => setPlaced(true));
  }, []);
  // Something else is open (the account menu, search): stand aside until it closes
  const [paused, setPaused] = useState(false);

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

  // Shown anyway if the first target takes a while
  useEffect(() => {
    const id = setTimeout(place, 700);
    return () => clearTimeout(id);
  }, [place]);

  // The light, drawn straight onto the dimming layer and the ring
  useLayoutEffect(() => {
    if (!dim.current || !ring.current || !cover.current) return;
    const s = createSpot(dim.current, ring.current, cover.current);
    spot.current = s;
    const onResize = () => s.redraw();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      s.stop();
      spot.current = null;
    };
  }, []);

  // Each step: go to its page, then look for its target. A new page closes the light while it loads; a step on the
  // same page keeps it where it was until the new target is found, so it glides straight there, unless the target
  // doesn't turn up quickly (the library when nobody has shared a syllabus), so the old part isn't left lit under
  // the new card.
  useEffect(() => {
    let seen = false;
    let hold = 0;
    if (step.to && window.location.pathname !== step.to) {
      spot.current?.close();
      navigate(step.to);
    } else {
      hold = window.setTimeout(() => {
        if (!seen) spot.current?.close();
      }, 250);
    }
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
        seen = true;
        clearInterval(timer);
        setFound({ at, el });
        return;
      }
      quiet = document.querySelector(".skel, [data-tour-loading]") ? 0 : quiet + 1;
      // An optional step is skipped once the page has finished loading without it. Any other step keeps looking
      // for a while, with its card up on its own and nothing lit.
      if (step.optional && quiet >= SETTLE_LOOKS) {
        clearInterval(timer);
        skip.current();
      } else if (Date.now() - started > GIVE_UP_MS) {
        clearInterval(timer);
        if (step.optional) skip.current();
        else spot.current?.close();
      }
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(hold);
    };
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
      const rect = { x: b.left - PAD, y: b.top - PAD, w: b.width + PAD * 2, h: b.height + PAD * 2 };
      spot.current?.to(rect, at);
      // The card goes below the lit part if it fits, else above it if there's more room there
      const cardHeight = card.current?.offsetHeight ?? 0;
      const below = window.innerHeight - (rect.y + rect.h) - GAP;
      const above = rect.y - GAP;
      const top = below < cardHeight + GAP && above > below;
      setAtTop((was) => (was === top ? was : top));
      place();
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
  }, [target, step, at, place]);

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

  return createPortal(
    <div className={`tour-layer${paused ? " is-paused" : ""}`}>
      {/* Takes every click, so nothing on the page changes under the card */}
      <div className="tour-block" />
      <div ref={dim} className="tour-dim" aria-hidden="true" />
      <div ref={cover} className="tour-cover" aria-hidden="true" />
      <div ref={ring} className="tour-ring" aria-hidden="true" />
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
        className={`tour-card${atTop ? " is-top" : ""}${isPhone ? " is-phone" : ""}${placed ? " is-placed" : ""}`}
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

// ---------- The light ----------
// Where the hole in the dimming is and how it moves, drawn straight onto the layer, the ring and the cover (no
// React render). to(): light this rect for this step. From one target to the next on the same page it glides
// there, frame by frame. close(): the hole fills in (the cover, a patch of dimming over it, fades in) and the ring
// fades out; opening on a new page is the reverse. Those two are CSS fades, not frames drawn here, because they
// happen while a page is loading and drawing, which holds up frames drawn by script but not CSS opacity fades.
// The same step following its target (a scroll) moves at once, so it never lags behind.

type Spot = { to: (rect: Rect, key: number) => void; close: () => void; redraw: () => void; stop: () => void };

function createSpot(dim: HTMLElement, ring: HTMLElement, cover: HTMLElement): Spot {
  let shown: Rect | null = null; // What's drawn now; null: closed, the whole page dimmed
  let goal: Rect | null = null;
  let goalKey: number | null = null;
  let tween: { from: Rect; start: number } | null = null;
  let frame = 0;
  let closing = 0; // The timer that finishes a close once the cover has faded in

  const place = (el: HTMLElement, r: Rect) => {
    el.style.width = `${r.w}px`;
    el.style.height = `${r.h}px`;
    el.style.transform = `translate3d(${r.x}px, ${r.y}px, 0)`;
  };

  const fade = (el: HTMLElement, to: number, animate: boolean) => {
    el.style.transition = animate && !reducedMotion() ? "" : "none";
    el.style.opacity = String(to);
  };

  const draw = (r: Rect | null) => {
    if (!r) {
      dim.style.clipPath = "none";
      return;
    }
    const W = window.innerWidth;
    const H = window.innerHeight;
    const rad = Math.min(RADIUS, r.w / 2, r.h / 2);
    const f = (n: number) => n.toFixed(1);
    const { x, y, w, h } = r;
    // The whole screen, minus a rounded rectangle (evenodd: the inner shape is a hole)
    const d =
      `M0 0H${W}V${H}H0Z` +
      `M${f(x + rad)} ${f(y)}H${f(x + w - rad)}A${f(rad)} ${f(rad)} 0 0 1 ${f(x + w)} ${f(y + rad)}` +
      `V${f(y + h - rad)}A${f(rad)} ${f(rad)} 0 0 1 ${f(x + w - rad)} ${f(y + h)}` +
      `H${f(x + rad)}A${f(rad)} ${f(rad)} 0 0 1 ${f(x)} ${f(y + h - rad)}` +
      `V${f(y + rad)}A${f(rad)} ${f(rad)} 0 0 1 ${f(x + rad)} ${f(y)}Z`;
    dim.style.clipPath = `path(evenodd, "${d}")`;
    place(ring, r);
    place(cover, r);
  };

  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  const tick = (now: number) => {
    frame = 0;
    if (!tween || !goal) return;
    const t = Math.min((now - tween.start) / GLIDE_MS, 1);
    const e = ease(t);
    const { from } = tween;
    shown = {
      x: from.x + (goal.x - from.x) * e,
      y: from.y + (goal.y - from.y) * e,
      w: from.w + (goal.w - from.w) * e,
      h: from.h + (goal.h - from.h) * e,
    };
    if (t >= 1) {
      tween = null;
      shown = goal;
    }
    draw(shown);
    if (tween) frame = requestAnimationFrame(tick);
  };

  // Open at the goal: drawn there with the cover over the hole, then the cover fades out and the ring in
  const open = () => {
    if (!goal) return;
    shown = goal;
    draw(shown);
    fade(cover, 1, false);
    cover.getBoundingClientRect(); // So the fade below starts from fully covered
    fade(cover, 0, true);
    fade(ring, 1, true);
  };

  draw(null);
  fade(ring, 0, false);
  fade(cover, 0, false);
  return {
    to(rect, key) {
      goal = rect;
      if (key !== goalKey) {
        goalKey = key;
        cancelAnimationFrame(frame);
        tween = null;
        const wasClosing = closing !== 0;
        clearTimeout(closing);
        closing = 0;
        // Lit before (a step on the same page) and not closing: glide from there. Otherwise open here.
        if (shown && !wasClosing && !reducedMotion()) {
          tween = { from: shown, start: performance.now() };
          frame = requestAnimationFrame(tick);
        } else {
          open();
        }
      } else if (!tween && !closing) {
        // Following its target: at once. A glide in progress just aims at the new place.
        shown = rect;
        draw(rect);
      }
    },
    close() {
      goalKey = null;
      goal = null;
      cancelAnimationFrame(frame);
      tween = null;
      if (!shown || closing) return;
      fade(cover, 1, true);
      fade(ring, 0, true);
      closing = window.setTimeout(() => {
        closing = 0;
        shown = null;
        draw(null);
        fade(cover, 0, false);
      }, CLOSE_MS + 60);
    },
    redraw: () => draw(shown),
    stop: () => {
      cancelAnimationFrame(frame);
      clearTimeout(closing);
    },
  };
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
