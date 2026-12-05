import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Button, Notice, PageSub, PageTitle, Spinner } from "../components/ui";
import WrappedScreen from "../components/WrappedScreen";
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
import { loadCardFont } from "../lib/wrappedImage";

// Term wrapped: your term in a few numbers, once it's over, with a picture to share. Not a tab: the calendar
// shows a card when it's ready, and so does a notification. The rules and numbers are in lib/wrapped.ts.
// /wrapped?preview shows the current term so far, for trying it out before a term has ended.
// The look: one loud poster covering the whole screen (components/WrappedScreen.tsx).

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
      // The card's font loads alongside, so the card opens already in it. Without it the card uses the system font.
      const [deadlines] = await Promise.all([loadWrappedDeadlines(), loadCardFont().catch(() => {})]);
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
      <main className="page">
        <PageTitle>Wrapped</PageTitle>
        <PageSub>Wrapped needs login. Add the Supabase keys to frontend/.env (see the README).</PageSub>
      </main>
    );
  }
  if (error) {
    return (
      <main className="page">
        <PageTitle>Wrapped</PageTitle>
        <Notice tone="error" className="mt-4">
          {error}
        </Notice>
      </main>
    );
  }
  if (state === null) {
    return (
      <main className="page">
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
      <main className="page">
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

  return <WrappedScreen stats={state.stats} preview={state.preview} />;
}

export default Wrapped;
