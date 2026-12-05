import { useEffect, useState, type CSSProperties } from "react";
import type { Deadline } from "../types";
import { courseLabel } from "../lib/courses";
import { lastWeekOf, lastWeekSeen, markLastWeekSeen, onTime, streakOf } from "../lib/rewards";
import { IconBolt, IconX } from "./Icons";

// "Last week: all 6 on time", the first time someone opens Cohort in a week. Most people never get the Sunday push
// (an iPhone only shows them once Cohort is on the Home Screen), so this is where they hear it. Only when at least
// half were on time; the rules are lastWeekOf() in lib/rewards.ts.

type Props = {
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  today: string;
};

const courseVar = (color: string | undefined, i: number) =>
  ({ "--c": color, animationDelay: `${200 + i * 70}ms` }) as CSSProperties;

function LastWeekCard({ deadlines, courseColors, today }: Props) {
  const week = lastWeekOf(deadlines, today);
  // Decided once, when the calendar first has its deadlines: shown this visit, then not again this week
  const [open, setOpen] = useState(() => week !== null && !lastWeekSeen(week.start));
  const start = week?.start;
  useEffect(() => {
    if (open && start) markLastWeekSeen(start);
  }, [open, start]);
  if (!open || !week) return null;

  const { items, onTime: onTimeCount } = week;
  const all = onTimeCount === items.length;
  const streak = streakOf(deadlines, today).current;
  // On time ones first, like the term bar fills from the left
  const bars = [...items.filter(onTime), ...items.filter((d) => !onTime(d))];

  return (
    <section className="week-card panel mb-4" aria-label="Last week">
      <div className="week-card-text">
        <p className="week-card-label">Last week</p>
        <p className="week-card-big">
          {all ? (items.length === 1 ? "Done on time" : `All ${items.length} on time`) : `${onTimeCount} of ${items.length} on time`}
        </p>
      </div>
      <div className="week-card-bar" aria-hidden="true">
        {bars.map((d, i) => (
          <span
            key={d.id ?? i}
            className={`term-tick${onTime(d) ? " is-done is-new" : ""}`}
            style={courseVar(courseColors[courseLabel(d)], i)}
          />
        ))}
      </div>
      {streak >= 2 && (
        <span className="term-streak" title="Deadlines in a row ticked on time">
          <IconBolt size={13} />
          {streak} in a row
        </span>
      )}
      <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setOpen(false)}>
        <IconX size={16} />
      </button>
    </section>
  );
}

export default LastWeekCard;
