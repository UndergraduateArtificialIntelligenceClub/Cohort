import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import WrappedScreen from "../components/WrappedScreen";
import { assignColors, loadCourseColors, PALETTE } from "../lib/courseColors";
import { longDate, todayISO } from "../lib/planner";
import { supabaseConfigured } from "../lib/supabase";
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
import { loadCardFonts } from "../lib/wrappedImage";

// Term wrapped: your term in a few numbers, once it's over, with a picture to share. Not a tab: the calendar
// shows a card when it's ready, and so does a notification. The rules and numbers are in lib/wrapped.ts.
// /wrapped?preview shows the current term so far, for trying it out before a term has ended.
// The look: one loud poster covering the whole screen, made from the app's own colors and shapes
// (components/WrappedScreen.tsx and WrappedCard.tsx).

type Loaded = { stats: WrappedStats; colors: Record<string, string>; preview: boolean } | "not-yet";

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
      // The card's fonts load alongside, so the card opens already in them. Without them it uses the system fonts.
      // Course colors are the calendar's; if they can't load, each course gets its usual default.
      const [deadlines, saved] = await Promise.all([
        loadWrappedDeadlines(),
        loadCourseColors().catch(() => ({})),
        loadCardFonts().catch(() => {}),
      ]);
      const term = wrappedTerm(deadlines, today) ?? (preview ? termOf(today) : null);
      if (!term) return "not-yet" as const;
      const stats = makeWrapped(deadlines, term, today, await loadWrappedExtras(term));
      // A preview of a term with nothing in it yet isn't worth showing
      if (stats.survived === 0) return "not-yet" as const;
      const { choices } = assignColors(deadlines, saved);
      const colors = Object.fromEntries(Object.entries(choices).map(([course, i]) => [course, PALETTE[i].hex]));
      return { stats, colors, preview: wrappedTerm(deadlines, today) === null };
    })()
      .then((loaded) => !stale && setState(loaded))
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [preview]);

  if (!supabaseConfigured) {
    return (
      <main className="page">
        <h1 className="page-title">Wrapped</h1>
        <p className="page-sub">Wrapped needs login. Add the Supabase keys to frontend/.env (see the README).</p>
      </main>
    );
  }
  if (error) {
    return (
      <main className="page">
        <h1 className="page-title">Wrapped</h1>
        <p className="notice notice-error mt-4">{error}</p>
      </main>
    );
  }
  if (state === null) {
    return (
      <main className="page">
        <p className="muted">Adding up your term…</p>
      </main>
    );
  }
  if (state === "not-yet") {
    // Every rule in wrappedTerm, with this term's dates. A date that has passed no longer holds it back, so
    // it's left out (in the first week of the next term, the last term's dates are behind us).
    const today = todayISO();
    const { term, earliest, withoutFinal } = wrappedOpening(today);
    return (
      <main className="page">
        <h1 className="page-title">Your wrapped isn't ready yet</h1>
        <p className="page-sub">
          It opens the day after your last {term.label} deadline, once you have at least {WRAPPED_MIN} school
          deadlines in the term{today < earliest ? `, and not before ${longDate(earliest)}` : ""}.
          {today < withoutFinal &&
            ` Without a final exam on your calendar, it waits until exams are over, on ${longDate(withoutFinal)}.`}
        </p>
        <Link to="/" className="btn mt-5">
          Back to your calendar
        </Link>
      </main>
    );
  }

  return <WrappedScreen stats={state.stats} colors={state.colors} preview={state.preview} />;
}

export default Wrapped;
