import AddToToday from "./AddToToday";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { Deadline } from "../types";
import { courseLabel, itemName } from "../lib/courses";
import { lateThisTerm, loadDismissed, saveDismissed } from "../lib/finishAsk";
import { bySchedule, courseCount, daysUntil, longDate, makeForecast, makePlan, weekLabel, whenLabel } from "../lib/planner";
import { IconCheck, IconChevronRight, IconTimer } from "./Icons";

// The calendar on phones (Calendar.tsx shows this in List view): the same Next up, Did you finish? and
// hell week as the desktop sidebar (CalendarSidebar.tsx), then every upcoming deadline grouped by day.
// The rules live in lib/planner.ts; this file only draws them.

type Props = {
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  today: string;
  onOpen: (d: Deadline) => void; // open the deadline sheet
  onToggleDone: (d: Deadline) => void;
  onShowWeek: (start: string) => void; // switch to Month view on that week
  // Exams with a "How cooked are you?" card waiting above the list (lib/examPoll.ts). Answering that ticks them
  // done, so they aren't also asked about under "Did you finish?".
  polled?: Set<string>;
  popping?: ReadonlySet<string>; // just ticked: shown ticked, with the pop (Calendar.tsx)
  progress?: ReactNode; // the term bar (components/TermProgress.tsx), first thing in the list
  // Right after an upload: when each new row drops in (Calendar.tsx, dropOrder). Undefined for the others.
  dropStyle?: (d: Deadline) => CSSProperties | undefined;  // "Tick all" on the late list: everything late this term, for catching up after joining partway through
  onTickAll?: (late: Deadline[]) => void;
};

// Deadlines further out than this wait behind "Show later deadlines", so the list stays short
const SOON_DAYS = 14;

const courseVar = (color: string | undefined) => ({ "--c": color }) as CSSProperties;

function countdown(date: string, today: string): string {
  const days = daysUntil(date, today);
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due in ${days} days`;
}

// Group heading: "Today", "Tomorrow", then "Mon, Nov 23"
function dayHeading(date: string, today: string): string {
  const days = daysUntil(date, today);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return longDate(date);
}

const byDate = (a: Deadline, b: Deadline) => bySchedule(a, b) || courseLabel(a).localeCompare(courseLabel(b));

type RowProps = {
  deadline: Deadline;
  color: string | undefined;
  onOpen: (d: Deadline) => void;
  onToggleDone: (d: Deadline) => void;
  popping?: boolean; // just ticked: shown ticked, with the pop
  drop?: CSSProperties; // just uploaded: drops in, after this delay
  withDate?: boolean; // name the day too, for lists that aren't grouped by day
};

// One deadline: a big tick circle on the left, the rest opens it. Also used under the month grid.
export function AgendaRow({ deadline: d, color, onOpen, onToggleDone, popping = false, drop, withDate = false }: RowProps) {
  const ticked = d.done || popping;
  return (
    <li
      className={`ag-row${ticked ? " is-done" : ""}${popping ? " is-popping" : ""}${drop ? " is-dropping" : ""}`}
      style={{ ...courseVar(color), ...drop }}
    >
      <button
        type="button"
        className="ag-tick"
        onClick={() => onToggleDone(d)}
        aria-pressed={!!ticked}
        aria-label={`${ticked ? "Mark not done" : "Mark done"}: ${itemName(d)}`}
      >
        <span>{ticked && <IconCheck size={14} />}</span>
      </button>
      <button type="button" className="ag-main" onClick={() => onOpen(d)}>
        <span className="ag-title">{d.title}</span>
        <span className="ag-meta">
          <i className="dot" />
          {courseLabel(d)}
          {withDate && ` · ${longDate(d.date)}`}
          {d.time && ` · ${whenLabel(d)}`}
          {d.weight != null && ` · ${d.weight}%`}
        </span>
      </button>
      {/* On the planner's Today list in one tap (components/PlannerPanel.tsx) */}
      <span className="ag-plan">
        <AddToToday deadline={d} />
      </span>
    </li>
  );
}

function AgendaList({
  deadlines,
  courseColors,
  today,
  onOpen,
  onToggleDone,
  onShowWeek,
  polled,
  popping,
  progress,
  dropStyle,
  onTickAll,
}: Props) {
  const [dismissed, setDismissed] = useState(loadDismissed);
  const [showLater, setShowLater] = useState(false);
  const [showLate, setShowLate] = useState(false);

  const plan = makePlan(deadlines, today, dismissed);
  const askFinished = plan.askFinished.filter((d) => !(d.id && polled?.has(d.id)));
  // Everything late this term (lib/finishAsk.ts), apart from what "Did you finish?" is already asking about
  const asking = new Set(askFinished);
  const late = lateThisTerm(deadlines, today).filter((d) => !asking.has(d));
  // openOnly, like the month grid's label and the Sunday notification: a week that's all ticked off isn't hell week
  const { hell, startEarly } = makeForecast(deadlines, today, { openOnly: true });
  const hero = plan.nextUp;

  // Everything still to come (done ones stay in place, crossed out), apart from the Next up card
  const upcoming = deadlines.filter((d) => daysUntil(d.date, today) >= 0 && d !== hero).sort(byDate);
  const soon = upcoming.filter((d) => daysUntil(d.date, today) < SOON_DAYS);
  const shown = showLater ? upcoming : soon;
  const groups: { date: string; items: Deadline[] }[] = [];
  for (const d of shown) {
    const last = groups[groups.length - 1];
    if (last?.date === d.date) last.items.push(d);
    else groups.push({ date: d.date, items: [d] });
  }

  function dismiss(d: Deadline) {
    if (!d.id) return;
    const next = new Set(dismissed).add(d.id);
    setDismissed(next);
    saveDismissed(next);
  }

  const row = (d: Deadline, withDate = false) => (
    <AgendaRow
      key={d.id ?? `${courseLabel(d)}-${d.title}-${d.date}`}
      deadline={d}
      color={courseColors[courseLabel(d)]}
      onOpen={onOpen}
      onToggleDone={onToggleDone}
      popping={!!d.id && !!popping?.has(d.id)}
      drop={dropStyle?.(d)}
      withDate={withDate}
    />
  );

  return (
    <div className="agenda" data-tour="calendar">
      {progress}
      {/* ---------- Hell week coming up ---------- */}
      {hell && (
        <button type="button" className="ag-hell" onClick={() => onShowWeek(hell.start)}>
          <span className="ag-hell-text">
            <span className="ag-hell-head">
              <span className="hell-tag">Hell week</span>
              <strong>{weekLabel(hell.start)}</strong>
            </span>
            <span className="muted">
              {hell.items.length} due across {courseCount(hell.items)} course{courseCount(hell.items) === 1 ? "" : "s"}
              {startEarly && ` · biggest: ${startEarly.title}`}
            </span>
          </span>
          <IconChevronRight size={20} className="text-ink-2" />
        </button>
      )}

      {/* ---------- Next up ---------- */}
      <section className="ag-sec" aria-labelledby="ag-next">
        <h2 id="ag-next" className="ag-h">
          Next up
        </h2>
        {hero ? (
          <div className="ag-hero" style={courseVar(courseColors[courseLabel(hero)])}>
            <span className="ag-meta">
              <i className="dot" />
              {courseLabel(hero)}
            </span>
            <button type="button" className="ag-hero-title" onClick={() => onOpen(hero)}>
              {hero.title}
            </button>
            <p className="ag-hero-when">
              <strong>{countdown(hero.date, today)}</strong> · {longDate(hero.date)}
              {hero.time && ` · ${whenLabel(hero)}`}
              {hero.weight != null && ` · ${hero.weight}% of grade`}
            </p>
            <div className="ag-hero-actions">
              {/* Just tapped: says so with a pop for a moment, then the next one takes its place */}
              {hero.id && popping?.has(hero.id) ? (
                <button type="button" className="btn btn-primary btn-lg flex-1 is-popping" disabled>
                  <IconCheck />
                  Done
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-lg flex-1"
                  onClick={() => onToggleDone(hero)}
                  aria-label={`Mark done: ${itemName(hero)}`}
                >
                  <IconCheck />
                  Mark done
                </button>
              )}
              {/* Start the timer on it (pages/LockIn.tsx) */}
              {hero.id && (
                <Link to={`/lockin?on=${hero.id}`} className="btn btn-lg btn-icon" aria-label={`Lock in on ${itemName(hero)}`} title="Lock in on this">
                  <IconTimer size={18} />
                </Link>
              )}
              <button type="button" className="btn btn-lg" onClick={() => onOpen(hero)}>
                Details
              </button>
            </div>
          </div>
        ) : (
          <div className="ag-calm">
            <p className="font-semibold">
              {upcoming.length ? "Nothing due in the next few days." : "You're all caught up."}
            </p>
            {!upcoming.length && <p className="muted">Nothing left to do. Add a syllabus from Upload.</p>}
          </div>
        )}
      </section>

      {/* ---------- Did you finish? (unticked deadlines 1–3 days late) ---------- */}
      {askFinished.length > 0 && (
        <section className="ag-sec" aria-labelledby="ag-ask">
          <h2 id="ag-ask" className="ag-h">
            Did you finish?
          </h2>
          <ul className="ag-list">
            {askFinished.map((d) => {
              // Just answered "Yes": the row says "Done" with a pop until it goes (POP_MS in Calendar.tsx), like
              // Next up, and takes no taps. It used to look unanswered for 2.2 seconds, so people tapped "Yes"
              // again, which counted as undo and saved it not done. "Done" is narrower than "Yes" and "No", so the
              // title is off too, or that second tap could open the deadline instead.
              const answered = !!d.id && !!popping?.has(d.id);
              return (
                <li key={d.id} className="ag-ask" style={courseVar(courseColors[courseLabel(d)])}>
                  <button type="button" className="ag-main" onClick={() => onOpen(d)} disabled={answered}>
                    <span className="ag-title">{d.title}</span>
                    <span className="ag-meta">
                      <i className="dot" />
                      {courseLabel(d)} · {longDate(d.date)}
                    </span>
                  </button>
                  {answered ? (
                    <button type="button" className="btn is-popping" disabled>
                      <IconCheck size={16} className="text-accent" />
                      Done
                    </button>
                  ) : (
                    <>
                      <button type="button" className="btn" onClick={() => onToggleDone(d)} aria-label={`Yes, I finished ${itemName(d)}`}>
                        Yes
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={() => dismiss(d)}
                        aria-label={`No, I didn't finish ${itemName(d)}`}
                      >
                        No
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ---------- Everything coming up, by day ---------- */}
      {groups.map((g) => (
        <section key={g.date} className="ag-sec" aria-label={dayHeading(g.date, today)}>
          {g.date === today && g.items.every((d) => d.done) ? (
            // Everything due today is ticked (the rows stay, crossed out)
            <h2 className="ag-h is-cleared">
              <IconCheck size={14} />
              You're clear today
            </h2>
          ) : (
            <h2 className="ag-h">{dayHeading(g.date, today)}</h2>
          )}
          <ul className="ag-list">{g.items.map((d) => row(d))}</ul>
        </section>
      ))}
      {hero && upcoming.length === 0 && <p className="muted">Nothing else coming up.</p>}
      {!showLater && upcoming.length > soon.length && (
        <button type="button" className="btn btn-lg btn-block" onClick={() => setShowLater(true)}>
          Show later deadlines ({upcoming.length - soon.length})
        </button>
      )}

      {/* ---------- Late this term, opened on purpose to tick off what got done ---------- */}
      {late.length > 0 &&
        (showLate ? (
          <section className="ag-sec" aria-labelledby="ag-late">
            <h2 id="ag-late" className="ag-h">
              Late this term
            </h2>
            {/* Everything late, "Did you finish?" ones included. At the top, so catching up after joining partway
                through doesn't mean scrolling past every late item first. */}
            {onTickAll && (
              <button
                type="button"
                className="btn btn-lg btn-block mb-2"
                onClick={() => onTickAll(lateThisTerm(deadlines, today))}
              >
                Tick all as done
              </button>
            )}
            <ul className="ag-list">{late.map((d) => row(d, true))}</ul>
            <button type="button" className="btn btn-lg btn-block" onClick={() => setShowLate(false)}>
              Hide late
            </button>
          </section>
        ) : (
          <button type="button" className="btn btn-lg btn-block" onClick={() => setShowLate(true)}>
            Show late ({late.length})
          </button>
        ))}
    </div>
  );
}

export default AgendaList;
