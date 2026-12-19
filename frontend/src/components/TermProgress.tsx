import { useState, type CSSProperties } from "react";
import type { Deadline } from "../types";
import { courseLabel } from "../lib/courses";
import { streakOf, termProgress } from "../lib/rewards";
import { momentsFrom } from "../lib/moments";
import { IconBolt, IconShare } from "./Icons";
import ShareCards from "./ShareCards";

// The term bar: one bar per school deadline this term (personal items aren't counted), filled in its course color
// once ticked, with the on-time streak next to it. At the top of the calendar sidebar, and of the list on phones.
// The rules are in lib/rewards.ts.

type Props = {
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  today: string;
  justDone?: string | null; // the deadline just ticked: its bar grows in
};

const courseVar = (color: string | undefined) => ({ "--c": color }) as CSSProperties;

// The bar fills from the left like a progress bar: done ones first, in the order they were ticked (so the one
// just ticked lands next to the last filled bar, not in a gap between unfinished ones), then the rest by due
// date. Ticks from before done times were recorded (done_at null) go first, by due date.
function barOrder(items: Deadline[]): Deadline[] {
  const done = items
    .filter((d) => d.done)
    .sort((a, b) => (a.done_at ?? "").localeCompare(b.done_at ?? ""));
  return [...done, ...items.filter((d) => !d.done)];
}

function TermProgress({ deadlines, courseColors, today, justDone }: Props) {
  const [sharing, setSharing] = useState(false);
  const progress = termProgress(deadlines, today);
  if (!progress) return null;
  const streak = streakOf(deadlines, today).current;
  const { items, done, term } = progress;
  // The cards there are to share right now (lib/moments.ts): a streak, hell week, an exam just cleared...
  const moments = sharing ? momentsFrom(deadlines, today) : [];

  return (
    <section className="term" aria-label={`${term.label}: ${done} of ${items.length} deadlines done`}>
      <div className="term-head">
        <p className="term-count">
          {/* key: the number bumps each time it changes */}
          <strong key={done} className="term-num">
            {done}
          </strong>{" "}
          of {items.length} done this term
        </p>
        {streak >= 2 && (
          <span key={streak} className="term-streak" title="Deadlines in a row ticked on time">
            <IconBolt size={13} />
            {streak} in a row
          </span>
        )}
        {done > 0 && (
          <button type="button" className="icon-btn term-share" aria-label="Share a card of your term" title="Share a card" onClick={() => setSharing(true)}>
            <IconShare size={15} />
          </button>
        )}
      </div>
      {/* Lots of deadlines (30 weekly quizzes) need thinner gaps to fit */}
      <div className={`term-bar${items.length > 50 ? " is-dense" : ""}`} aria-hidden="true">
        {barOrder(items).map((d, i) => (
          <span
            key={d.id ?? i}
            className={`term-tick${d.done ? " is-done" : ""}${d.id && d.id === justDone ? " is-new" : ""}`}
            style={courseVar(courseColors[courseLabel(d)])}
          />
        ))}
      </div>
      {sharing && moments.length > 0 && <ShareCards cards={moments} onClose={() => setSharing(false)} />}
    </section>
  );
}

export default TermProgress;
