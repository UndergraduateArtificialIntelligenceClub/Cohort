import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { IconShare } from "../components/Icons";
import { longDate, todayISO, weekLabel } from "../lib/planner";
import { supabaseConfigured } from "../lib/supabase";
import {
  loadWrappedDeadlines,
  loadWrappedExtras,
  makeWrapped,
  termOf,
  wrappedOpening,
  wrappedTerm,
  STREAK_MIN,
  WRAPPED_MIN,
  type Wrapped as WrappedStats,
} from "../lib/wrapped";
import { shareWrappedImage, SITE } from "../lib/wrappedImage";

// Term wrapped: your term in a few numbers, once it's over, with a picture to share. Not a tab: the calendar
// shows a card when it's ready, and so does a notification. The rules and numbers are in lib/wrapped.ts.
// /wrapped?preview shows the current term so far, for trying it out before a term has ended.

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

type Loaded = { stats: WrappedStats; preview: boolean } | "not-yet";

function Wrapped() {
  const [params] = useSearchParams();
  const preview = params.has("preview");
  const [state, setState] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState("");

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

  async function share(stats: WrappedStats) {
    setSharing(true);
    setShareNote("");
    try {
      const result = await shareWrappedImage(stats);
      if (result === "saved") setShareNote("Saved to your downloads. Post it wherever you like.");
    } catch (e) {
      setShareNote(e instanceof Error ? e.message : "Couldn't make the picture.");
    } finally {
      setSharing(false);
    }
  }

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

  const { stats: w } = state;
  const tickedPercent = Math.round((w.ticked / w.survived) * 100);
  return (
    <main className="page wrap">
      <div className="page-head">
        <div>
          <h1 className="page-title">{w.term.label}, wrapped</h1>
          <p className="page-sub">
            {state.preview
              ? "A preview of your term so far. The real thing opens at the end of term."
              : "Your term in a few numbers. Only you can see this page."}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" disabled={sharing} onClick={() => share(w)}>
            {sharing ? <span className="spinner" /> : <IconShare />}
            Share a picture
          </button>
        </div>
      </div>
      {shareNote && <p className="notice notice-info mb-4">{shareNote}</p>}

      <ul className="wrap-grid">
        <li className="wrap-card wrap-hero">
          <span className="wrap-num">{w.survived}</span>
          <span className="wrap-what">{w.survived === 1 ? "deadline survived" : "deadlines survived"}</span>
          <span className="muted">
            Across {plural(w.courses, "course")}
            {w.exams > 0 && `, with ${plural(w.exams, "exam")} written`}.
          </span>
        </li>

        {w.heaviest && (
          <li className="wrap-card">
            <span className="wrap-num wrap-num-text">{weekLabel(w.heaviest.start)}</span>
            <span className="wrap-what">your hell week</span>
            <span className="muted">
              {w.heaviest.due} things due across {plural(w.heaviest.courses, "course")}. You made it.
            </span>
          </li>
        )}

        {w.busiestDay && (
          <li className="wrap-card">
            <span className="wrap-num wrap-num-text">{longDate(w.busiestDay.date)}</span>
            <span className="wrap-what">your busiest day</span>
            <span className="muted">{w.busiestDay.due} things due at once.</span>
          </li>
        )}

        {w.ticked > 0 && (
          <li className="wrap-card">
            <span className="wrap-num">{tickedPercent}%</span>
            <span className="wrap-what">ticked done</span>
            <span className="muted">
              {w.ticked} of {w.survived} checked off in Cohort.
            </span>
          </li>
        )}

        {w.bestStreak >= STREAK_MIN && (
          <li className="wrap-card">
            <span className="wrap-num">{w.bestStreak}</span>
            <span className="wrap-what">in a row, on time</span>
            <span className="muted">Your longest streak of deadlines ticked on or before the day they were due.</span>
          </li>
        )}

        {w.style && (
          <li className="wrap-card">
            <span className="wrap-num wrap-num-text">{w.style}</span>
            <span className="wrap-what">how you get things done</span>
            <span className="muted">
              {w.lastMinute} finished on the day they were due, {w.early} two or more days early
              {w.nightOwl > 0 && `, ${w.nightOwl} between midnight and 5 AM`}.
            </span>
          </li>
        )}

        {w.cookedAnswers > 0 && (
          <li className="wrap-card">
            <span className="wrap-num">{w.cookedTimes}</span>
            <span className="wrap-what">{w.cookedTimes === 1 ? "time you said you were cooked" : "times you said you were cooked"}</span>
            <span className="muted">
              Out of {plural(w.cookedAnswers, "exam")} you answered about.
              {w.cookedTimes > 0 && ` You survived ${w.cookedTimes === 1 ? "it" : "all of them"}.`}
            </span>
          </li>
        )}

        {w.buddies > 0 && (
          <li className="wrap-card">
            <span className="wrap-num">{w.buddies}</span>
            <span className="wrap-what">{w.buddies === 1 ? "study buddy" : "study buddies"}</span>
            <span className="muted">Matched this term.</span>
          </li>
        )}

        {w.helped > 0 && (
          <li className="wrap-card">
            <span className="wrap-num">{w.helped}</span>
            <span className="wrap-what">{w.helped === 1 ? "classmate helped" : "classmates helped"}</span>
            <span className="muted">They used a syllabus you shared instead of uploading their own.</span>
          </li>
        )}
      </ul>

      <p className="muted mt-5 text-sm">
        The picture has your numbers and {SITE} on it, and no course names. Nothing is posted for you.
      </p>
    </main>
  );
}

export default Wrapped;
