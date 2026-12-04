import { useState, type CSSProperties, type ReactNode } from "react";
import { courseLabel } from "../lib/courses";
import type { DateSuggestion, FinalSuggestion } from "../lib/dateChanges";
import { longDate, timeLabel } from "../lib/planner";
import type { Deadline } from "../types";

// "3 classmates moved this from Thu, Mar 12 to Thu, Mar 19. Move mine / Keep mine": shown on the calendar when
// classmates who got a course from the same library entry changed one of its dates (lib/dateChanges.ts).
// FinalDateCard below is the same for a final exam date classmates added.
// Neither has a close button, on purpose: a date that may be wrong or missing is worth one answer, and either
// answer closes it.
type Props = {
  deadline: Deadline;
  suggestion: DateSuggestion;
  color: string;
  onMove: () => Promise<void>;
  onKeep: () => Promise<void>;
};

const courseVar = (color: string) => ({ "--c": color }) as CSSProperties;

// The two buttons, shared by both cards: runs the pressed one, keeps both disabled meanwhile, shows its error
function Answers({ yes, no, onYes, onNo }: { yes: ReactNode; no: ReactNode; onYes: () => Promise<void>; onNo: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      // On success the card is gone, so there's nothing to switch back on
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <>
      {error && <p className="notice notice-error mt-2">{error}</p>}
      <div className="date-change-actions">
        <button type="button" disabled={busy} className="btn btn-primary" onClick={() => run(onYes)}>
          {yes}
        </button>
        <button type="button" disabled={busy} className="btn" onClick={() => run(onNo)}>
          {no}
        </button>
      </div>
    </>
  );
}

function DateChangeCard({ deadline, suggestion, color, onMove, onKeep }: Props) {
  const later = suggestion.to_date > suggestion.from_date;
  return (
    <section className="date-change mb-4" style={courseVar(color)} aria-label={`A date change for ${deadline.title}`}>
      <p className="date-change-what">
        <i className="dot" />
        {courseLabel(deadline)} · <strong>{deadline.title}</strong>
      </p>
      <p>
        {suggestion.movers} classmates moved this from <strong>{longDate(suggestion.from_date)}</strong> to{" "}
        <strong>{longDate(suggestion.to_date)}</strong>. Yours is still on {longDate(suggestion.from_date)}.
      </p>
      {/* A wrong move later means a missed deadline, so say where to check before trusting it */}
      <p className="muted">
        {later
          ? "That's later than yours. Check eClass or ask your prof before you move it."
          : "That's earlier than yours. Check eClass or ask your prof if you're not sure."}{" "}
        In a different section? Keep yours.
        {/* Only the day moves. A new day often comes with a new time, and a reminder goes by the time. */}
        {deadline.time && ` Only the day changes: the time stays ${timeLabel(deadline.time)}, so check that too.`}
      </p>
      <Answers yes={`Move mine to ${longDate(suggestion.to_date)}`} no="Keep mine" onYes={onMove} onNo={onKeep} />
    </section>
  );
}

type FinalProps = {
  suggestion: FinalSuggestion;
  color: string | undefined;
  onAdd: () => Promise<void>;
  onSkip: () => Promise<void>;
};

// "3 classmates added the final on Tue, Apr 20. Add it / No thanks"
export function FinalDateCard({ suggestion, color, onAdd, onSkip }: FinalProps) {
  return (
    <section
      className="date-change mb-4"
      style={color ? courseVar(color) : undefined}
      aria-label={`A final exam date for ${suggestion.course}`}
    >
      <p className="date-change-what">
        <i className="dot" />
        {suggestion.course} · <strong>Final exam</strong>
      </p>
      <p>
        {suggestion.adders} classmates added the final on <strong>{longDate(suggestion.to_date)}</strong>. You don't have
        one on your calendar yet.
      </p>
      {/* Bear Tracks is where a student's own exam schedule is, so it's the check that settles it */}
      <p className="muted">
        Check your exam schedule on Bear Tracks first, and add the start time from there. In a different section? Yours
        may be on another day.
      </p>
      <Answers yes={`Add it on ${longDate(suggestion.to_date)}`} no="No thanks" onYes={onAdd} onNo={onSkip} />
    </section>
  );
}

export default DateChangeCard;
