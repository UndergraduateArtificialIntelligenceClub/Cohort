import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { Deadline } from "../types";
import { courseLabel, isPersonal, itemName } from "../lib/courses";
import { loadDismissed, saveDismissed } from "../lib/finishAsk";
import { morphName } from "../lib/morph";
import { bySchedule, courseCount, daysUntil, isSatExam, longDate, makeForecast, makePlan, timeLabel, weekLabel } from "../lib/planner";
import { buddyLink } from "../lib/studyBuddy";
import { IconCheck, IconChevronRight, IconClock, IconPlus, IconUpload, IconUser, IconUsers, IconWeight } from "./Icons";
import { Button, Dot, Skeleton, SkeletonBar, SkeletonBlock, SkeletonCircle, SkeletonDay, SkeletonLines, SkeletonRow, StateRow } from "./ui";

// The calendar's List view on every screen size (Calendar.tsx): hell week, Next up, Did you finish? (the
// recently late ones), then every upcoming deadline grouped by day. The rules live in lib/planner.ts; this file
// only draws them. Each day's section carries data-day, so the week strip above can jump to it.

type Props = {
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  today: string;
  onOpen: (d: Deadline) => void; // open it in place in the editor
  onToggleDone: (d: Deadline) => void;
  onShowWeek: (start: string) => void; // switch to Month view on that week
  onAdd: () => void; // start adding one on today
  // The one open in the editor (components/DeadlineEditor.tsx), and the editor itself. It takes the place of that
  // deadline's row (or Next up), or of the Add button when it's a new one.
  editing: Deadline | null;
  editor: ReactNode;
  // Just added: its row drops in
  fresh?: string | null;
  // Exams with a "How cooked are you?" card waiting above the list (lib/examPoll.ts). Answering that ticks them
  // done, so they aren't also asked about under "Did you finish?".
  polled?: Set<string>;
  popping?: ReadonlySet<string>; // just ticked: shown ticked, with the pop (Calendar.tsx)
  progress?: ReactNode; // the term bar (components/TermProgress.tsx), first thing in the list
  // Right after an upload: when each new row drops in (Calendar.tsx, dropOrder). Undefined for the others.
  dropStyle?: (d: Deadline) => CSSProperties | undefined;
};

// Deadlines further out than this wait behind "Show later deadlines", so the list stays short
const SOON_DAYS = 14;
// Worth this much of the grade or more: a study buddy is offered right on the row, where a partner helps most
const HEAVY_WEIGHT = 20;

// The course color, and the name the deadline editor morphs with (lib/morph.ts): a deadline's row (or Next up) and
// its editor share one, so the editor grows out of the row and back into it. Headings get one too, so they slide
// along with the rows when the editor opens or closes.
const courseVar = (color: string | undefined, d?: Deadline) =>
  ({ "--c": color, "--morph": d && morphName(d.id) }) as CSSProperties;
const headVar = (key: string) => ({ "--morph": `ag-h-${key}` }) as CSSProperties;

// When it's due, without the word "Due" (screen readers get it from the sr-only text beside it)
function countdown(date: string, today: string): string {
  const days = daysUntil(date, today);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}

// Group heading: "Today", "Tomorrow", then "Mon, Nov 23"
function dayHeading(date: string, today: string): string {
  const days = daysUntil(date, today);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return longDate(date);
}

// Whose it is: the course's color dot and name, or for a personal item just a person icon (the word is for screen
// readers)
function Owner({ d }: { d: Deadline }) {
  if (isPersonal(d)) {
    return (
      <span className="ag-owner" title="Personal">
        <IconUser size={13} />
        <span className="sr-only">Personal</span>
      </span>
    );
  }
  return (
    <span className="ag-owner">
      <Dot />
      {courseLabel(d)}
    </span>
  );
}

// When: a clock and the time ("5:00 PM"). Screen readers hear whether it's when it's due or when an exam starts.
function Time({ d }: { d: Deadline }) {
  if (!d.time) return null;
  const starts = isSatExam(d);
  return (
    <span className="ag-time">
      <IconClock size={13} />
      {!isPersonal(d) && <span className="sr-only">{starts ? "Starts" : "Due"}</span>}
      {timeLabel(d.time)}
    </span>
  );
}

// How much of the grade it's worth: a balance scale and the percent
function Weight({ percent }: { percent: number }) {
  return (
    <span className="ag-time" title={`${percent}% of your grade`}>
      <IconWeight size={13} />
      {percent}%<span className="sr-only"> of grade</span>
    </span>
  );
}

const byDate = (a: Deadline, b: Deadline) => bySchedule(a, b) || courseLabel(a).localeCompare(courseLabel(b));

type RowProps = {
  deadline: Deadline;
  color: string | undefined;
  onOpen: (d: Deadline) => void;
  onToggleDone: (d: Deadline) => void;
  // Just added: it drops into its place
  fresh?: boolean;
  popping?: boolean; // just ticked: shown ticked, with the cross-off (Calendar.tsx)
  drop?: CSSProperties; // just uploaded: drops in, after this delay
};

// One deadline: a big tick circle on the left, the rest opens it in place. Also used under the month grid.
// Ticking (not unticking) gets a little celebration: the tick pops and a line crosses the title out
// (.is-popping in index.css), while Calendar.tsx keeps it in popping.
export function AgendaRow({ deadline: d, color, onOpen, onToggleDone, fresh = false, popping = false, drop }: RowProps) {
  const ticked = d.done || popping;
  return (
    <li
      className={`ag-row${ticked ? " is-done" : ""}${fresh ? " is-fresh" : ""}${popping ? " is-popping" : ""}${drop ? " is-dropping" : ""}`}
      style={{ ...courseVar(color, d), ...drop }}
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
      <button type="button" className="ag-main" data-opens={d.id} onClick={() => onOpen(d)}>
        <span className="ag-title">{d.title}</span>
        <span className="ag-meta">
          <Owner d={d} />
          <Time d={d} />
          {/* Only the weights worth noticing, so the rows stay short; every weight is in the deadline's editor */}
          {d.weight != null && d.weight >= HEAVY_WEIGHT && <Weight percent={d.weight} />}
        </span>
      </button>
      {/* Heavy ones are where a study partner helps most. The link lands on this course's row. */}
      {d.weight != null && d.weight >= HEAVY_WEIGHT && !d.done && d.course !== null && (
        <Link
          to={buddyLink(d.course)}
          className="ag-buddy"
          aria-label={`Find a study buddy in ${courseLabel(d)}`}
          title={`Find a study buddy in ${courseLabel(d)}`}
        >
          <IconUsers size={18} />
        </Link>
      )}
    </li>
  );
}

// While the calendar loads: the List view's shape (the week strip, Next up, the Add button, a day of rows) in grey,
// so nothing jumps when the real thing arrives. Hidden from screen readers; Calendar.tsx says "Loading" for them.
export function AgendaSkeleton() {
  return (
    <Skeleton>
      <div className="week">
        {[0, 1, 2, 3, 4, 5, 6].map((day) => (
          <SkeletonDay key={day}>
            <SkeletonBar width={10} height={8} />
            <SkeletonCircle size={34} />
          </SkeletonDay>
        ))}
      </div>
      <div className="agenda">
        <SkeletonBlock height={191} />
        <SkeletonBlock height={48} className="ag-add" style={{ borderRadius: 999 }} />
        <div className="ag-sec">
          <SkeletonBar width={72} height={10} />
          {[62, 48, 55].map((width) => (
            <SkeletonRow key={width}>
              <SkeletonCircle size={24} />
              <SkeletonLines>
                <SkeletonBar width={`${width}%`} />
                <SkeletonBar width={88} height={9} />
              </SkeletonLines>
            </SkeletonRow>
          ))}
        </div>
      </div>
    </Skeleton>
  );
}

function AgendaList({
  deadlines,
  courseColors,
  today,
  onOpen,
  onToggleDone,
  onShowWeek,
  onAdd,
  polled,
  editing,
  editor,
  fresh,
  popping,
  progress,
  dropStyle,
}: Props) {
  const [dismissed, setDismissed] = useState(loadDismissed);
  const [showLater, setShowLater] = useState(false);

  const plan = makePlan(deadlines, today, dismissed);
  const askFinished = plan.askFinished.filter((d) => !(d.id && polled?.has(d.id)));
  // openOnly, like the month grid's label and the Sunday notification: a week that's all ticked off isn't hell week
  const { hell, startEarly } = makeForecast(deadlines, today, { openOnly: true });
  const hero = plan.nextUp;

  // Everything still to come (done ones stay in place, crossed out), apart from the Next up card
  const upcoming = deadlines.filter((d) => daysUntil(d.date, today) >= 0 && d !== hero).sort(byDate);
  const soon = upcoming.filter((d) => daysUntil(d.date, today) < SOON_DAYS);
  const isOpen = (d: Deadline) => !!d.id && d.id === editing?.id;
  // One opened from the search further out than two weeks brings the later ones out with it, and they stay out
  if (!showLater && upcoming.some(isOpen) && !soon.some(isOpen)) setShowLater(true);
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

  const row = (d: Deadline) =>
    isOpen(d) ? (
      <li key={d.id} className="ag-edit">
        {editor}
      </li>
    ) : (
      <AgendaRow
        key={d.id ?? `${courseLabel(d)}-${d.title}-${d.date}`}
        deadline={d}
        color={courseColors[courseLabel(d)]}
        onOpen={onOpen}
        onToggleDone={onToggleDone}
        fresh={!!d.id && d.id === fresh}
        popping={!!d.id && !!popping?.has(d.id)}
        drop={dropStyle?.(d)}
      />
    );

  return (
    <div className="agenda">
      {progress}
      {/* ---------- Hell week coming up ---------- */}
      {hell && (
        <button type="button" className="ag-hell" onClick={() => onShowWeek(hell.start)}>
          <span className="ag-hell-text">
            <span className="ag-hell-head">
              <span className="hell-tag">Big week</span>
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
      <section className="ag-sec" aria-labelledby="ag-next" data-day={hero?.date}>
        {/* The block says it by itself; screen readers still hear the heading */}
        <h2 id="ag-next" className="sr-only">
          Next up
        </h2>
        {hero && isOpen(hero) ? (
          editor
        ) : hero ? (
          // Keyed, so when it's marked done the next one pops in to take its place
          <div key={hero.id ?? hero.title} className="ag-hero" style={courseVar(courseColors[courseLabel(hero)], hero)}>
            {/* The title first, then the course on its own line, then when and the weight */}
            <button type="button" className="ag-hero-title" data-opens={hero.id} onClick={() => onOpen(hero)}>
              {hero.title}
            </button>
            <p className="ag-meta ag-hero-course">
              <Owner d={hero} />
            </p>
            <p className="ag-hero-when">
              <strong>
                <span className="sr-only">Due </span>
                {countdown(hero.date, today)}
              </strong>
              {/* "Today" and "Tomorrow" already say the day */}
              {daysUntil(hero.date, today) > 1 && <span>{longDate(hero.date)}</span>}
              <Time d={hero} />
              {hero.weight != null && <Weight percent={hero.weight} />}
            </p>
            <div className="ag-hero-actions">
              {/* Just tapped: says so with a pop for a moment, then the next one takes its place */}
              {hero.id && popping?.has(hero.id) ? (
                <Button variant="primary" size="lg" className="flex-1 is-popping" icon={<IconCheck />} disabled>
                  Done
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="lg"
                  className="flex-1"
                  icon={<IconCheck />}
                  onClick={() => onToggleDone(hero)}
                  aria-label={`Mark done: ${itemName(hero)}`}
                >
                  Mark done
                </Button>
              )}
              <Button size="lg" onClick={() => onOpen(hero)}>
                Details
              </Button>
            </div>
          </div>
        ) : (
          // No school deadline in the next few days. With nothing at all ahead (the term's over, or everything's
          // in the past), the next step is usually next term's syllabus, so that's offered right here.
          <StateRow
            icon={<IconCheck size={16} />}
            title={upcoming.length ? "Clear for the next few days" : "All caught up"}
            action={
              !upcoming.length && (
                <Button to="/upload" size="sm" icon={<IconUpload size={14} />}>
                  Upload a syllabus
                </Button>
              )
            }
          />
        )}
      </section>

      {/* Right under what's next: the same button the Month view has under its day list. Grows into the editor. */}
      {editing && !editing.id ? (
        <div className="ag-add">{editor}</div>
      ) : (
        <Button
          size="lg"
          block
          className="ag-add"
          icon={<IconPlus />}
          data-opens="add"
          style={{ "--morph": morphName() } as CSSProperties}
          onClick={onAdd}
        >
          Add a deadline
        </Button>
      )}

      {/* ---------- Did you finish? (unticked deadlines 1–3 days late) ---------- */}
      {askFinished.length > 0 && (
        <section className="ag-sec" aria-labelledby="ag-ask">
          <h2 id="ag-ask" className="ag-h" style={headVar("ask")}>
            Did you finish?
          </h2>
          <ul className="ag-list">
            {askFinished.map((d) => {
              if (isOpen(d)) {
                return (
                  <li key={d.id} className="ag-edit">
                    {editor}
                  </li>
                );
              }
              // Just answered "Yes": the row says "Done" with a pop until it goes (POP_MS in Calendar.tsx), like
              // Next up, and takes no taps (#203). It used to look unanswered for 2.2 seconds, so people tapped "Yes"
              // again, which counted as undo and saved it not done. "Done" is narrower than "Yes" and "No", so the
              // title is off too, or that second tap could open the deadline instead.
              const answered = !!d.id && !!popping?.has(d.id);
              return (
                <li key={d.id} className="ag-ask" style={courseVar(courseColors[courseLabel(d)], d)}>
                  <button type="button" className="ag-main" data-opens={d.id} onClick={() => onOpen(d)} disabled={answered}>
                    <span className="ag-title">{d.title}</span>
                    <span className="ag-meta">
                      <Owner d={d} />
                      <span>{longDate(d.date)}</span>
                    </span>
                  </button>
                  {answered ? (
                    <Button className="is-popping" icon={<IconCheck size={16} className="text-accent" />} disabled>
                      Done
                    </Button>
                  ) : (
                    <>
                      <Button onClick={() => onToggleDone(d)} aria-label={`Yes, I finished ${itemName(d)}`}>
                        Yes
                      </Button>
                      <Button variant="quiet" onClick={() => dismiss(d)} aria-label={`No, I didn't finish ${itemName(d)}`}>
                        No
                      </Button>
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
        <section key={g.date} className="ag-sec" aria-label={dayHeading(g.date, today)} data-day={g.date}>
          {g.date === today && g.items.every((d) => d.done) ? (
            // Everything due today is ticked (the rows stay, crossed out)
            <h2 className="ag-h is-cleared" style={headVar(g.date)}>
              <IconCheck size={14} />
              You're clear today
            </h2>
          ) : (
            <h2 className="ag-h" style={headVar(g.date)}>
              {dayHeading(g.date, today)}
            </h2>
          )}
          <ul className="ag-list">{g.items.map(row)}</ul>
        </section>
      ))}
      {hero && upcoming.length === 0 && <p className="ag-h">Nothing else coming up</p>}
      {!showLater && upcoming.length > soon.length && (
        <Button variant="quiet" className="ag-later" style={headVar("later")} onClick={() => setShowLater(true)}>
          Show later deadlines ({upcoming.length - soon.length})
        </Button>
      )}
    </div>
  );
}

export default AgendaList;
