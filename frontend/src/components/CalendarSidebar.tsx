import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { Deadline } from "../types";
import { courseLabel, itemName } from "../lib/courses";
import { buddyLink } from "../lib/studyBuddy";
import { dayLabel, daysUntil, fullDate, isSatExam, longDate, makeAgenda, timeLabel } from "../lib/planner";
import { lateThisTerm, loadDismissed } from "../lib/finishAsk";
import AddToToday from "./AddToToday";
import { IconCheck } from "./Icons";

// The panel next to the calendar: one 7-day agenda, grouped by day. The rules live in
// lib/planner.ts (makeAgenda); this file only draws them. The heaviest week is shown on the grid itself.

type Props = {
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  today: string;
  onOpen: (d: Deadline) => void; // open the deadline popup
  onToggleDone: (d: Deadline) => void;
  onHoverDate: (date: string | null) => void; // outline that day on the grid
  popping?: ReadonlySet<string>; // just ticked: shown ticked, with the pop, before leaving (Calendar.tsx)
  progress?: ReactNode; // the term bar (components/TermProgress.tsx), under the date
  clearedToday?: boolean; // everything due today was ticked: Today says "You're clear today"
  // "Tick all" on the late list: everything late this term, for catching up after joining partway through
  onTickAll?: (late: Deadline[]) => void;
};

// How many rows show before "N more by ...". One extra row is shown instead of a "1 more" link.
const ROW_CAP = 6;
// Worth this much of the grade or more: the weight is highlighted and a study buddy link is offered
const HEAVY_WEIGHT = 20;

const courseVar = (color: string | undefined) => ({ "--c": color }) as CSSProperties;

const isHeavy = (d: Deadline) => d.weight != null && d.weight >= HEAVY_WEIGHT;

// Something about to leave the list gets its own height to close from (index.css: leave-close), so it shrinks
// smoothly from the first frame instead of from a guess
const measure = (el: HTMLElement | null) => {
  el?.style.setProperty("--leave-h", `${el.offsetHeight}px`);
};
const rowKey = (d: Deadline) => d.id ?? `${courseLabel(d)}-${d.title}-${d.date}`;

function summary(leftToday: number, later: number): string {
  if (leftToday === 0) return later === 0 ? "Nothing due in the next 7 days" : `Nothing left today · ${later} in the next 7 days`;
  return `${leftToday} left today · ${later === 0 ? "nothing else" : `${later} more`} in the next 7 days`;
}

function CalendarSidebar({
  deadlines,
  courseColors,
  today,
  onOpen,
  onToggleDone,
  onHoverDate,
  popping,
  progress,
  clearedToday,
  onTickAll,
}: Props) {
  // "No" answers to "Did you finish?" on the phone list also hide those from Overdue here
  const [dismissed] = useState(loadDismissed);
  const [showAll, setShowAll] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [showLate, setShowLate] = useState(false);

  const agenda = makeAgenda(deadlines, today, dismissed);
  // Everything late this term (lib/finishAsk.ts), apart from the Overdue rows already at the top of Today
  const overdueNow = new Set(agenda.days[0].overdue);
  const late = lateThisTerm(deadlines, today).filter((d) => !overdueNow.has(d));

  // Cap the rows across all days, keeping their order
  const all = agenda.days.flatMap((day) => [...day.overdue, ...day.items]);
  const capped = !showAll && all.length > ROW_CAP + 1;
  const visible = new Set(capped ? all.slice(0, ROW_CAP) : all);
  const hidden = all.length - visible.size;
  const expandable = all.length > ROW_CAP + 1;

  // One deadline. Hovering outlines its day on the grid; clicking the title opens it.
  // withDay: the done list isn't grouped by day, so its rows name the day.
  const row = (d: Deadline, { overdue = false, withDay = false } = {}) => {
    const pop = !!d.id && !!popping?.has(d.id);
    const ticked = d.done || pop;
    return (
    <li
      key={rowKey(d)}
      ref={pop ? measure : undefined}
      className={`side-row${ticked ? " is-done" : ""}${pop ? " is-popping" : ""}`}
      onMouseEnter={() => onHoverDate(d.date)}
      onMouseLeave={() => onHoverDate(null)}
    >
      <button
        type="button"
        className="tick"
        aria-label={`${ticked ? "Mark not done" : "Mark done"}: ${itemName(d)}`}
        onClick={() => onToggleDone(d)}
      >
        {ticked && <IconCheck size={14} />}
      </button>
      <div className="side-row-text">
        <div className="side-row-top">
          {overdue && <span className="side-tag">Overdue</span>}
          <button type="button" className="side-row-title" onClick={() => onOpen(d)} title={d.title}>
            {d.title}
          </button>
        </div>
        <p className="side-meta">
          <span className="side-course" style={courseVar(courseColors[courseLabel(d)])}>
            <i className="dot" />
            {courseLabel(d)}
          </span>
          {(overdue || withDay) && <span>{dayLabel(d.date, today)}</span>}
          {d.time && <span>{isSatExam(d) ? `Starts ${timeLabel(d.time)}` : timeLabel(d.time)}</span>}
          {d.weight != null && <span className={isHeavy(d) ? "side-heavy" : undefined}>{d.weight}% of grade</span>}
          {!ticked && <AddToToday deadline={d} />}
        </p>
        {/* Due today or tomorrow: one tap to start the timer on it (pages/LockIn.tsx) */}
        {!ticked && d.id && d.course !== null && daysUntil(d.date, today) >= 0 && daysUntil(d.date, today) <= 1 && (
          <Link to={`/lockin?on=${d.id}`} className="side-buddy side-lock">
            Lock in on this →
          </Link>
        )}
        {/* Heavy ones are where a study partner helps most. The link lands on this course's row. */}
        {isHeavy(d) && !d.done && d.course !== null && (
          <Link to={buddyLink(d.course)} className="side-buddy">
            Find a study buddy in {courseLabel(d)} →
          </Link>
        )}
      </div>
    </li>
    );
  };

  return (
    <aside className="side panel" aria-labelledby="side-title">
      <header className="side-head">
        <h2 id="side-title" className="side-title">
          {fullDate(today)}
        </h2>
        <p className="side-sub">{summary(agenda.leftToday, agenda.laterThisWeek)}</p>
        {progress}
      </header>

      {agenda.days.map((day, i) => {
        const overdue = day.overdue.filter((d) => visible.has(d));
        const items = day.items.filter((d) => visible.has(d));
        const empty = day.overdue.length + day.items.length === 0;
        // Today and tomorrow always show; a day whose rows are all past the cap is left for "N more"
        if (!empty && overdue.length + items.length === 0) return null;
        const label = i === 0 ? "Today" : longDate(day.date);
        // Every row this day was just ticked: the card (today and tomorrow stay, saying "Clear") or the whole
        // day (later days only show while they have something) leaves with them
        const all = [...day.overdue, ...day.items];
        const lastOnes = all.length > 0 && all.every((d) => !!d.id && !!popping?.has(d.id));
        const dayLeaves = lastOnes && i >= 2;
        const cardLeaves = lastOnes && i < 2;
        return (
          <section
            key={day.date}
            ref={dayLeaves ? measure : undefined}
            className={`side-day${dayLeaves ? " is-leaving" : ""}`}
            aria-label={i === 0 ? `Today, ${longDate(day.date)}` : label}
          >
            <div className="side-day-head">
              {i === 0 && empty && clearedToday ? (
                // Everything that was due today is ticked: a small win worth saying, not just "Clear"
                <h3 className="side-day-label is-today is-cleared">
                  <IconCheck size={14} />
                  You're clear today
                </h3>
              ) : (
                <h3 className={`side-day-label${i === 0 ? " is-today" : ""}`}>{label}</h3>
              )}
              {empty && !(i === 0 && clearedToday) && <span className="side-clear">Clear</span>}
            </div>
            {!empty && (
              <ul
                ref={cardLeaves ? measure : undefined}
                className={`rows${i === 0 ? " side-card" : ""}${cardLeaves ? " is-leaving" : ""}`}
              >
                {overdue.map((d) => row(d, { overdue: true }))}
                {items.map((d) => row(d))}
              </ul>
            )}
          </section>
        );
      })}

      {(expandable || agenda.done.length > 0 || late.length > 0) && (
        <footer className="side-foot">
          {expandable ? (
            <button type="button" className="side-link" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
              {capped ? `${hidden} more by ${longDate(all[all.length - 1].date)}` : "Show less"}
            </button>
          ) : (
            <span />
          )}
          {late.length > 0 && (
            <button
              type="button"
              className="side-done-toggle"
              aria-expanded={showLate}
              aria-controls="side-late"
              onClick={() => setShowLate((v) => !v)}
            >
              {late.length} late <span className="side-chev" aria-hidden="true">›</span>
            </button>
          )}
          {agenda.done.length > 0 && (
            <button
              type="button"
              className="side-done-toggle"
              aria-expanded={showDone}
              aria-controls="side-done"
              onClick={() => setShowDone((v) => !v)}
            >
              {agenda.done.length} done <span className="side-chev" aria-hidden="true">›</span>
            </button>
          )}
        </footer>
      )}
      {showLate && late.length > 0 && (
        <>
          {/* Everything late, the Overdue rows at the top included. Above the list, so it's there without scrolling
              past every late item. */}
          {onTickAll && (
            <button type="button" className="btn btn-sm mt-3" onClick={() => onTickAll(lateThisTerm(deadlines, today))}>
              Tick all as done
            </button>
          )}
          <ul id="side-late" className="rows side-done" aria-label="Late this term">
            {late.map((d) => row(d, { withDay: true }))}
          </ul>
        </>
      )}
      {showDone && agenda.done.length > 0 && (
        <ul id="side-done" className="rows side-done" aria-label="Done in the next 7 days">
          {agenda.done.map((d) => row(d, { withDay: true }))}
        </ul>
      )}
    </aside>
  );
}

export default CalendarSidebar;
