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
import { MAX_DISPLAY_NAME, cleanName, nameProblem } from "../lib/displayName";
import { supabase, supabaseConfigured } from "../lib/supabase";
import { goToStep, stopTour, TOUR, useTour, type TourStep } from "../lib/tour";
import { markWelcomed } from "../lib/welcome";
import { useDialog } from "../lib/useDialog";
import { useIsPhone } from "../lib/useIsPhone";

// The guided tour (lib/tour.ts has the steps): it goes to each step's page itself, the page dims, and a ring lights
// up the one thing on it, with a card next to it saying what it's for. Next, Back, Skip (or Escape) to stop. The
// last card sends a new account to its first upload; the starter quests carry on from there.
//
// Each step waits for its page to be ready: the page's code and data load after it opens, and anything else open
// over it must close first, so the ring never lands on a loading placeholder or under a popup. A step whose target
// isn't there once the page has loaded (the course library before anyone shared a syllabus), or is covered by
// something, is skipped rather than pointing at nothing. Nothing on the page can be clicked while a card is up.

const RING_PAD = 6;
const CARD_GAP = 12;
const EDGE = 12;
// Room for the sticky top bar when scrolling a tall target's top into view
const TOP_BAR = 96;
// How often to look for the page being ready, how many looks in a row it has to stay ready (parts of a page load at
// different times), and how long to wait for that before going ahead anyway
const POLL_MS = 150;
const SETTLED_LOOKS = 3;
const GIVE_UP_MS = 6000;

export default function Tour({ user }: { user: User }) {
  const tour = useTour();
  if (!tour) return null;
  return <TourRun user={user} at={tour.step} replay={tour.replay} />;
}

function TourRun({ user, at, replay }: { user: User; at: number; replay: boolean }) {
  const navigate = useNavigate();
  const step = TOUR[at];
  const last = at === TOUR.length - 1;
  // Which way we're going, so a step that can't be shown is skipped in that direction
  const direction = useRef<1 | -1>(1);
  // The target's place on screen, and whether it's been checked as visible (so the card doesn't flash first)
  const [target, setTarget] = useState<Element | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [ready, setReady] = useState(false);
  // Waiting for something else that's open to close
  const [paused, setPaused] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 });
  const isPhone = useIsPhone();
  const titleId = useId();
  const bodyId = useId();

  const showing = ready && !!rect;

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
      setTarget(null);
      setReady(false);
      goToStep(Math.max(next, 0));
    },
    [at, finish],
  );

  // This step can't be shown: carry on the way we were going. Going back past the first, go forward instead, so
  // the tour never sits with nothing to show. Held in a ref so the page re-rendering doesn't restart the wait.
  const skip = useRef(() => {});
  useLayoutEffect(() => {
    skip.current = () => {
      const next = at + direction.current;
      go(next < 0 ? at + 1 : next);
    };
  });

  const { ref } = useDialog({ onEscape: () => finish(), onBackdrop: () => {} });

  // Each step: go to its page, wait for it to load, then find what to light up
  useEffect(() => {
    if (window.location.pathname !== step.to) navigate(step.to);
    let started = Date.now();
    let looks = 0;
    const timer = setInterval(() => {
      // Something else is open (the account menu, search): wait for it to close, with the page undimmed so it can
      // be used, and without counting the time
      const blocked = popupOpen();
      setPaused(blocked);
      if (blocked) {
        started = Date.now();
        looks = 0;
        return;
      }
      // Something on the page is taking long (a part that never finishes loading): light up the target if it's
      // there anyway, rather than skip a step that can be shown
      if (Date.now() - started > GIVE_UP_MS) {
        clearInterval(timer);
        const el = window.location.pathname === step.to ? findStepTarget(step) : null;
        return el ? setTarget(el) : skip.current();
      }
      // Still loading (placeholders up, or a part that's coming), somewhere else, or something else is open
      const loading = document.querySelector(".skel, [data-tour-loading]");
      if (window.location.pathname !== step.to || document.visibilityState !== "visible" || loading) {
        looks = 0;
        return;
      }
      if (++looks < SETTLED_LOOKS) return;
      clearInterval(timer);
      const el = findStepTarget(step);
      if (el) setTarget(el);
      else skip.current();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [step, navigate]);

  // Once found: bring it into view, and check nothing is covering it before showing the card
  useEffect(() => {
    if (!target) return;
    const box = target.getBoundingClientRect();
    const behavior = reducedMotion() ? "auto" : "smooth";
    // Something taller than most of the screen (the calendar, the shop's items): its top in view, below the top
    // bar, rather than centred with its top cut off
    const tall = box.height > window.innerHeight * 0.6;
    const inView = tall
      ? box.top >= TOP_BAR && box.top <= window.innerHeight * 0.4
      : box.top >= EDGE && box.bottom <= window.innerHeight - EDGE;
    if (!inView && tall) window.scrollTo({ top: window.scrollY + box.top - TOP_BAR, behavior });
    else if (!inView) target.scrollIntoView({ block: "center", behavior });
    const check = setTimeout(
      () => {
        if (covered(target)) skip.current();
        else setReady(true);
      },
      inView ? 0 : 450,
    );
    return () => clearTimeout(check);
  }, [target]);

  // Follow the target while it moves (a smooth scroll, the page settling, the window resizing)
  useEffect(() => {
    if (!target) return;
    let frame = 0;
    let lastKey = "";
    const follow = () => {
      if (target.isConnected) {
        const box = target.getBoundingClientRect();
        const key = `${box.left}|${box.top}|${box.width}|${box.height}`;
        if (key !== lastKey) {
          lastKey = key;
          setRect(box);
        }
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  // The card's size, to place it next to the target without running off the screen
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const { offsetWidth: width, offsetHeight: height } = el;
    setCardSize((size) => (size.width === width && size.height === height ? size : { width, height }));
  }, [at, ready, isPhone, askName, nameError]);

  // The card mounts hidden while the first page loads, so autoFocus wouldn't do it: focus the name field or the main
  // button each time a card shows
  useEffect(() => {
    if (showing) card.current?.querySelector<HTMLElement>("[data-tour-focus]")?.focus();
  }, [showing, at]);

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
      const { error } = await supabase.auth.updateUser({
        data: { full_name: clean },
      });
      setSaving(false);
      if (error) return setNameError("Couldn't save your name. Try again, or leave it for now.");
      reloadMe();
    }
    go(at + 1);
  }

  const ring: CSSProperties | undefined =
    showing && rect
      ? {
          left: rect.left - RING_PAD,
          top: rect.top - RING_PAD,
          width: rect.width + RING_PAD * 2,
          height: rect.height + RING_PAD * 2,
        }
      : undefined;

  return createPortal(
    // While the next page loads the page is dimmed but still takes clicks, so a popup that opens meanwhile can be
    // closed. Once the card is up, the layer takes every click so nothing changes under it.
    <div className={`tour-layer${showing ? "" : " is-waiting"}${paused && !showing ? " is-paused" : ""}`}>
      <div className={`tour-ring${showing ? "" : " is-waiting"}`} style={ring} aria-hidden="true" />
      <div
        ref={(el) => {
          ref.current = el;
          card.current = el;
        }}
        tabIndex={-1}
        role="dialog"
        aria-modal={showing}
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className={`tour-card${isPhone ? " is-docked" : ""}${showing ? "" : " is-waiting"}`}
        style={rect ? placeCard(rect, cardSize, isPhone) : undefined}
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
              replay ? (
                <>
                  <span className="flex-1" />
                  <button type="button" className="btn btn-sm" onClick={() => go(at - 1)}>
                    Back
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => finish()} data-tour-focus>
                    Done
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => finish()}>
                    Look around first
                  </button>
                  <span className="flex-1" />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => finish("/upload")}
                    data-tour-focus
                  >
                    Add my first course
                  </button>
                </>
              )
            ) : (
              <>
                {/* "Replay the tour" in the account menu brings it back */}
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

// Is something else on top of the middle of the target's part on screen (a chat over the page on a phone)? The part
// on screen, so a target taller than the screen isn't tested at its very bottom, under the phone's bottom tabs.
function covered(el: Element): boolean {
  const box = el.getBoundingClientRect();
  const left = Math.max(box.left, 0);
  const right = Math.min(box.right, window.innerWidth);
  const top = Math.max(box.top, 0);
  const bottom = Math.min(box.bottom, window.innerHeight);
  const x = Math.min(Math.max((left + right) / 2, 1), window.innerWidth - 1);
  const y = Math.min(Math.max((top + bottom) / 2, 1), window.innerHeight - 1);
  const hit = document.elementsFromPoint(x, y).find((h) => !h.closest(".tour-layer"));
  return !!hit && !el.contains(hit) && !hit.contains(el);
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Computers: next to the target without covering it: under it if there's room, else above, else to its right or
// left (a tall column like Classmates' course spaces only has room beside it), lined up with it and kept on screen.
// With no room anywhere (a target nearly as big as the screen, like the calendar), wherever there's the most.
// Phones: docked to the top or bottom of the screen, whichever is away from the target, at full width.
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
    above: {
      top: rect.top - RING_PAD - CARD_GAP - size.height,
      left: centredX,
    },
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
