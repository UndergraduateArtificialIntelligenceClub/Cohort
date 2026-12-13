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

// The guided tour (lib/tour.ts has the steps). It goes to each step's page itself, dims it, and lights up the one
// thing on it, with the card right next to it: under it if there's room, else over it, else (the calendar, the
// shop, taller than the screen) docked at the bottom of the screen on top of it. Next, Back, Skip (or Escape) to
// stop. The last card sends a new account to its first upload, or to its quests.
//
// The same every time a step shows, whichever way you got there. Before, the card's side was measured again every
// frame, so it went to the bottom, then flipped to the top when the course library loaded above the upload box,
// and stayed at the bottom on the way back from the next step, because the page was scrolled differently. Now:
// - each step scrolls its target to the same place every time (scrollToStep), not only when it's out of view
// - the card's side is picked once per step, after the page has finished loading and the target has stopped
//   moving, and never changes for that step after that: it only follows the target if the page moves
// - a step's fallback target (the calendar views when no calendar shows) is only used once its page has finished
//   loading without the real one, never just because the real one is a moment late
//
// Smooth on purpose, because it runs over everything, theme effects included. The dimming is one layer with a
// rounded hole cut out of it (clip-path), so there are no seams. The hole glides from one target to the next on the
// same page, and fades closed and open again around the new target when the page changes (createSpot below, which
// draws straight onto the layer, never through React). The card glides to its new place once that's decided, and
// is moved straight onto the card (no React render), so it never lags behind a scroll.

const PAD = 6; // Room around the lit part
const RADIUS = 10; // The hole's corners, the same as the ring's
const POLL_MS = 100; // How often to look for a step's target
const QUIET_LOOKS = 2; // Looks in a row with nothing loading before the page counts as loaded
const SETTLE_LOOKS = 4; // Looks in a row with nothing loading before a step's target counts as missing
const LOADING_WAIT_MS = 2000; // The longest a found target waits for the rest of its page to finish loading
const GIVE_UP_MS = 6000; // How long to keep looking for a target before leaving the card on its own
const STILL_FRAMES = 6; // Frames in a row the target hasn't moved before the card's side is picked
const STILL_WAIT_MS = 1500; // The longest that waits (something on the page that never stops moving)
const GLIDE_MS = 380; // The hole moving to a new target on the same page
const CARD_MS = 460; // The card gliding to its new place
const CLOSE_MS = 220; // The hole filling in, the same as .tour-cover's fade (finished a little after, to be sure)
const GAP = 12; // Between the lit part and the card
const EDGE = 12; // Between the card and the edge of the screen
const CARD_GLIDE = `transform ${CARD_MS}ms cubic-bezier(0.65, 0, 0.35, 1), opacity 200ms ease`;
const CARD_STILL = "opacity 200ms ease";

type Rect = { x: number; y: number; w: number; h: number };
// Where the card goes for a step: under the lit part, over it, or docked at the bottom of the screen on top of it
type Side = "below" | "above" | "docked";

export default function Tour({ user }: { user: User }) {
  const tour = useTour();
  if (!tour) return null;
  return <TourRun user={user} at={tour.step} />;
}

function TourRun({ user, at }: { user: User; at: number }) {
  const navigate = useNavigate();
  const step = TOUR[at];
  const last = at === TOUR.length - 1;
  const titleId = useId();
  const bodyId = useId();
  const card = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const safe = useRef<HTMLDivElement>(null);
  const spot = useRef<Spot | null>(null);
  // Which way we're going, so an optional step that isn't there is skipped in that direction
  const direction = useRef<1 | -1>(1);
  // What's lit up, kept with its step, so a new step starts with nothing found without resetting anything
  const [found, setFound] = useState<{ at: number; el: Element } | null>(null);
  const target = found?.at === at ? found.el : null;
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

  // Moves the card, straight onto the element. rect null: no target, docked at the bottom of the screen.
  const moveCard = useCallback((rect: Rect | null, side: Side, glide: boolean) => {
    const el = card.current;
    if (!el) return;
    const band = usableBand(safe.current);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const centre = rect ? rect.x + rect.w / 2 : window.innerWidth / 2;
    const x = clamp(centre - w / 2, EDGE, window.innerWidth - w - EDGE);
    let y = band.bottom - h;
    if (rect && side === "below") y = rect.y + rect.h + GAP;
    else if (rect && side === "above") y = rect.y - GAP - h;
    y = clamp(y, band.top, band.bottom - h);
    el.style.transition = glide && !reducedMotion() ? CARD_GLIDE : CARD_STILL;
    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }, []);

  // Docked at the bottom until the first target is found
  useLayoutEffect(() => {
    moveCard(null, "docked", false);
  }, [moveCard]);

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
      quiet = document.querySelector(".skel, [data-tour-loading]") ? 0 : quiet + 1;
      const waited = Date.now() - started;
      const take = (el: Element) => {
        seen = true;
        clearInterval(timer);
        setFound({ at, el });
      };
      // The real target, once the rest of its page has loaded too, so nothing loading above it moves it after the
      // card has picked its side
      const el = findTarget(step.target);
      if (el && (quiet >= QUIET_LOOKS || waited > LOADING_WAIT_MS)) return take(el);
      if (el) return;
      // The fallback only once the page has finished loading without the real one, so it's the same every time
      const instead = step.fallback ? findTarget(step.fallback) : null;
      if (instead && (quiet >= SETTLE_LOOKS || waited > GIVE_UP_MS / 2)) return take(instead);
      // An optional step is skipped once the page has finished loading without it. Any other step keeps looking
      // for a while, with its card up on its own and nothing lit.
      if (step.optional && quiet >= SETTLE_LOOKS) {
        clearInterval(timer);
        skip.current();
      } else if (waited > GIVE_UP_MS) {
        clearInterval(timer);
        if (step.optional) skip.current();
        else {
          spot.current?.close();
          moveCard(null, "docked", true);
        }
      }
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(hold);
    };
  }, [at, step, navigate, moveCard]);

  // Once found: scroll it to its place, wait for it to stop moving, then pick the card's side once and glide the
  // card there. After that the light and the card only follow it (a scroll, a resize, something above it changing
  // size), on the same side.
  useEffect(() => {
    if (!target) return;
    let el = target;
    if (!inStickyBar(el)) scrollToStep(el, card.current?.offsetHeight ?? 0, safe.current);

    const began = performance.now();
    let side: Side | null = null;
    let last: Rect | null = null;
    let still = 0;
    let frame = 0;
    let settling = 0;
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
      if (side) return moveCard(rect, side, false);
      // Its side waits until it has held still (the scroll above and the page sliding in have finished)
      still = last && sameRect(last, rect) ? still + 1 : 0;
      last = rect;
      if (still < STILL_FRAMES && performance.now() - began < STILL_WAIT_MS) return;
      side = pickSide(rect, card.current?.offsetHeight ?? 0, safe.current);
      // The first card of the tour fades in where it goes; after that it glides from the last step's place
      moveCard(rect, side, placing.current);
      place();
    };
    // At most once a frame, and only when something happened
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    // Every frame until the side is picked
    const settle = () => {
      measure();
      settling = side ? 0 : requestAnimationFrame(settle);
    };
    const observer = new ResizeObserver(soon);
    observer.observe(el);
    // The page growing or shrinking moves what's under it; the card changing size (a name error) moves it
    const page = new ResizeObserver(soon);
    page.observe(document.body);
    if (card.current) page.observe(card.current);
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
  }, [target, step, at, place, moveCard]);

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
      {/* The screen minus the notch and the home bar, measured for where the card can go */}
      <div ref={safe} className="tour-safe" aria-hidden="true" />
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
        className={`tour-card${placed ? " is-placed" : ""}`}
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

// ---------- Where things go ----------

// Where the card can go: the screen minus the notch and the home bar (.tour-safe), less a margin
function usableBand(safe: HTMLElement | null): { top: number; bottom: number } {
  const box = safe?.getBoundingClientRect();
  return { top: (box?.top ?? 0) + EDGE, bottom: (box?.bottom ?? window.innerHeight) - EDGE };
}

// Under the lit part if the card fits there, else over it, else docked at the bottom of the screen on top of it
function pickSide(rect: Rect, cardHeight: number, safe: HTMLElement | null): Side {
  const band = usableBand(safe);
  if (band.bottom - (rect.y + rect.h + GAP) >= cardHeight) return "below";
  if (rect.y - GAP - band.top >= cardHeight) return "above";
  return "docked";
}

// Scrolls a step's target to the same place every time, wherever the page was scrolled before, so going back to a
// step looks exactly like the first time. If it fits with the card under it, the two together are centred in the
// part of the screen below the top bar; if it's taller (the calendar, the shop), its top goes just under the top
// bar. Done with scroll-margin, so a column that scrolls on its own (Classmates) is scrolled too.
function scrollToStep(el: Element, cardHeight: number, safe: HTMLElement | null) {
  if (!(el instanceof HTMLElement)) return;
  const band = usableBand(safe);
  const bar = Math.max(stuckBarBottom(), band.top - EDGE);
  const height = el.getBoundingClientRect().height;
  const fits = bar + PAD + height + PAD + GAP + cardHeight <= band.bottom;
  const before = el.style.scrollMargin;
  el.style.scrollMargin = fits
    ? `${bar + PAD}px 0 ${PAD + GAP + cardHeight + (window.innerHeight - band.bottom)}px 0`
    : `${bar + PAD + 8}px 0 0 0`;
  el.scrollIntoView({ block: fits ? "center" : "start", behavior: reducedMotion() ? "auto" : "smooth" });
  // Where it scrolls to is worked out when it's called
  el.style.scrollMargin = before;
}

// Where the sticky top bar ends once the page is scrolled and it's stuck, which it is wherever a step scrolls to.
// Not where it is now: at the top of the page it sits lower, so measuring it then scrolled a step differently
// coming from another page than coming back from the next step.
function stuckBarBottom(): number {
  const bar = document.querySelector<HTMLElement>(".nav-wrap");
  if (!bar) return 0;
  const style = getComputedStyle(bar);
  if (style.display === "none") return 0;
  if (style.position !== "sticky" && style.position !== "fixed") return 0;
  return (parseFloat(style.top) || 0) + bar.offsetHeight;
}

// In the sticky top bar (the coin pill): scrolling the page doesn't move it, so it isn't scrolled to
function inStickyBar(el: Element): boolean {
  for (let at: Element | null = el; at && at !== document.body; at = at.parentElement) {
    const { position } = getComputedStyle(at);
    if (position === "fixed" || position === "sticky") return true;
  }
  return false;
}

const sameRect = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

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
