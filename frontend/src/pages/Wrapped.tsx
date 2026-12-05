import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useSearchParams } from "react-router";
import { IconShare, IconShuffle } from "../components/Icons";
import { Button, IconButton, Notice, PageSub, PageTitle, Spinner } from "../components/ui";
import WrappedCard from "../components/WrappedCard";
import { longDate, todayISO } from "../lib/planner";
import { supabaseConfigured } from "../lib/supabase";
import { toast } from "../lib/toast";
import {
  loadWrappedDeadlines,
  loadWrappedExtras,
  makeWrapped,
  termOf,
  wrappedOpening,
  wrappedTerm,
  WRAPPED_MIN,
  type Wrapped as WrappedStats,
} from "../lib/wrapped";
import { LOOKS, shareWrappedCard } from "../lib/wrappedImage";

// Term wrapped: your term in a few numbers, once it's over, with a picture to share. Not a tab: the calendar
// shows a card when it's ready, and so does a notification. The rules and numbers are in lib/wrapped.ts.
// /wrapped?preview shows the current term so far, for trying it out before a term has ended.
// The look: one loud story card (components/WrappedCard.tsx), which is also exactly the picture that's shared.

type Loaded = { stats: WrappedStats; preview: boolean } | "not-yet";

function Wrapped() {
  const [params] = useSearchParams();
  const preview = params.has("preview");
  const [state, setState] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!supabaseConfigured) return;
    let stale = false;
    (async () => {
      const today = todayISO();
      const deadlines = await loadWrappedDeadlines();
      const term = wrappedTerm(deadlines, today) ?? (preview ? termOf(today) : null);
      if (!term) return "not-yet" as const;
      const stats = makeWrapped(deadlines, term, today, await loadWrappedExtras(term));
      // A preview of a term with nothing in it yet isn't worth showing
      return stats.survived === 0 ? ("not-yet" as const) : { stats, preview: wrappedTerm(deadlines, today) === null };
    })()
      .then((loaded) => !stale && setState(loaded))
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [preview]);

  if (!supabaseConfigured) {
    return (
      <main className="page wrap">
        <PageTitle>Wrapped</PageTitle>
        <PageSub>Wrapped needs login. Add the Supabase keys to frontend/.env (see the README).</PageSub>
      </main>
    );
  }
  if (error) {
    return (
      <main className="page wrap">
        <PageTitle>Wrapped</PageTitle>
        <Notice tone="error" className="mt-4">
          {error}
        </Notice>
      </main>
    );
  }
  if (state === null) {
    return (
      <main className="page wrap">
        <p className="muted flex items-center gap-2">
          <Spinner />
          Adding up your term…
        </p>
      </main>
    );
  }
  if (state === "not-yet") {
    // Every rule in wrappedTerm, with this term's dates. A date that has passed no longer holds it back, so
    // it's left out (in the first week of the next term, the last term's dates are behind us).
    const today = todayISO();
    const { term, earliest, withoutFinal } = wrappedOpening(today);
    return (
      <main className="page wrap wrap-not-yet">
        <PageTitle>Your wrapped isn't ready yet</PageTitle>
        {/* Why it's blocked, so it stays */}
        <PageSub>
          It opens the day after your last {term.label} deadline, once you have at least {WRAPPED_MIN} school
          deadlines in the term{today < earliest ? `, and not before ${longDate(earliest)}` : ""}.
          {today < withoutFinal &&
            ` Without a final exam on your calendar, it waits until exams are over, on ${longDate(withoutFinal)}.`}
        </PageSub>
        <Button to="/" className="mt-5">
          Back to your calendar
        </Button>
      </main>
    );
  }

  return <WrappedDone stats={state.stats} preview={state.preview} />;
}

// The card, and under it the two things to do with it: change its look, and share it
function WrappedDone({ stats: w, preview }: { stats: WrappedStats; preview: boolean }) {
  const card = useRef<SVGSVGElement>(null);
  const tilt = useRef<HTMLDivElement>(null);
  const [look, setLook] = useState(savedLook);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState("");
  const shown = useCountUp(w.survived);

  function shuffle() {
    const next = (look + 1) % LOOKS.length;
    setLook(next);
    try {
      localStorage.setItem(LOOK_KEY, String(next));
    } catch {
      // Private windows can refuse; the look just isn't remembered
    }
    // A little hop as the card changes, so the press is felt
    if (prefersMotion()) {
      tilt.current?.animate(
        [{ scale: 1 }, { scale: 0.94, rotate: "-2deg" }, { scale: 1.02, rotate: "1deg" }, { scale: 1, rotate: "0deg" }],
        { duration: 420, easing: "cubic-bezier(0.3, 0, 0.2, 1)" }
      );
    }
  }

  async function share() {
    if (!card.current) return;
    setSharing(true);
    setShareError("");
    try {
      const result = await shareWrappedCard(card.current, w);
      // The share sheet says for itself when it worked; a download is silent, so say where it went
      if (result === "saved") toast("Picture saved to your downloads");
    } catch (e) {
      setShareError(e instanceof Error ? e.message : "Couldn't make the picture.");
    } finally {
      setSharing(false);
    }
  }

  // The card leans toward the pointer, like picking up a real card (mouse only, and only when motion is welcome)
  function lean(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse" || !prefersMotion()) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width - 0.5;
    const y = (e.clientY - box.top) / box.height - 0.5;
    e.currentTarget.style.setProperty("--lean-x", `${(-y * 8).toFixed(2)}deg`);
    e.currentTarget.style.setProperty("--lean-y", `${(x * 10).toFixed(2)}deg`);
  }
  function unlean(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.style.removeProperty("--lean-x");
    e.currentTarget.style.removeProperty("--lean-y");
  }

  return (
    <main className="page wrap">
      {/* The card says the term and "wrapped" for itself; the heading is for screen readers */}
      <h1 className="sr-only">{preview ? `${w.term.label} so far` : `${w.term.label}, wrapped`}</h1>
      <div className="wrap-stage" onPointerMove={lean} onPointerLeave={unlean}>
        <div ref={tilt} className="wrap-tilt">
          <WrappedCard ref={card} stats={w} look={look} shown={shown} className="wrap-card" />
        </div>
      </div>
      <div className="wrap-actions">
        <IconButton variant="raised" label="Change the card's look" title="Change the look" onClick={shuffle}>
          <IconShuffle size={20} />
        </IconButton>
        <Button variant="primary" icon={<IconShare size={18} />} loading={sharing} onClick={share}>
          Share
        </Button>
      </div>
      {shareError && (
        <Notice tone="error" className="mt-4">
          {shareError}
        </Notice>
      )}
    </main>
  );
}

const LOOK_KEY = "cohort.wrappedLook";
function savedLook(): number {
  try {
    const n = Number(localStorage.getItem(LOOK_KEY));
    return Number.isInteger(n) && n >= 0 && n < LOOKS.length ? n : 0;
  } catch {
    return 0;
  }
}

// The big number counts up once when the page opens, a small "ta-da". With less motion asked for, it's just the
// number. Screen readers get the number from the card's label, not the ticking digits.
function useCountUp(to: number): number {
  const [shown, setShown] = useState(() => (prefersMotion() ? 0 : to));
  useEffect(() => {
    if (!prefersMotion()) return;
    const start = performance.now();
    const length = 900;
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - start) / length);
      // Ease out: fast at first, settling on the number
      setShown(Math.round(to * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return shown;
}

const prefersMotion = () => window.matchMedia("(prefers-reduced-motion: no-preference)").matches;

export default Wrapped;
