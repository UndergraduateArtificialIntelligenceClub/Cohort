import type { CSSProperties } from "react";
import type { Deadline } from "../types";
import { courseLabel } from "../lib/courses";
import { streakOf, termProgress } from "../lib/rewards";
import { IconBolt } from "./Icons";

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
  const progress = termProgress(deadlines, today);
  if (!progress) return null;
  const streak = streakOf(deadlines, today).current;
  const { items, done, term } = progress;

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
    </section>
  );
}

export default TermProgress;
