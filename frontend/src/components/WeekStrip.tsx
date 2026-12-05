import { useRef, type PointerEvent } from "react";
import type { Deadline } from "../types";
import { courseLabel } from "../lib/courses";
import { addDays, weekLabel, weekStart } from "../lib/planner";
import { Dot } from "./ui";

// The weeks as a row of days above the calendar list: today in a lime circle, a colored dot for each thing due
// (hollow once done), and the crunch week's days warm. It starts at this week and swipes (or drags, with a mouse)
// a whole week at a time to later ones, never earlier, with no scrollbar. Tapping a day jumps to it (Calendar.tsx
// decides how).

type Props = {
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  today: string;
  inHellWeek: (date: string) => boolean;
  onPick: (date: string) => void;
};

// Past this many dots a day shows "+N" instead, so the row never gets crowded
const MAX_DOTS = 3;
// At least this many weeks after this one, and as far as the deadlines go (up to a year)
const MIN_AHEAD = 8;
const MAX_WEEKS = 52;
// A mouse press that moves further than this is a drag, not a tap on a day
const DRAG_SLOP = 6;

const WEEKDAY = new Intl.DateTimeFormat("en-CA", { weekday: "narrow", timeZone: "UTC" });
const MONTH = new Intl.DateTimeFormat("en-CA", { month: "short", timeZone: "UTC" });
const LONG = new Intl.DateTimeFormat("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const weeksBetween = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / (7 * 86_400_000));

function WeekStrip({ deadlines, courseColors, today, inHellWeek, onPick }: Props) {
  const thisWeek = weekStart(today);
  const dates = deadlines.map((d) => d.date).sort();
  const ahead = Math.min(MAX_WEEKS, Math.max(MIN_AHEAD, dates.length ? weeksBetween(thisWeek, weekStart(dates[dates.length - 1])) : 0));
  const weeks = Array.from({ length: 1 + ahead }, (_, i) => addDays(thisWeek, i * 7));
  const byDate = new Map<string, Deadline[]>();
  for (const d of deadlines) byDate.set(d.date, [...(byDate.get(d.date) ?? []), d]);

  // Dragging with a mouse (touch and trackpads scroll by themselves). Snapping is off while the pointer holds the
  // row, so it follows the pointer exactly, then it settles on the nearest week. A drag doesn't count as a tap.
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  function press(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    drag.current = { x: e.clientX, left: e.currentTarget.scrollLeft, moved: false };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < DRAG_SLOP) return;
    if (!d.moved) {
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.classList.add("is-dragging");
    }
    e.currentTarget.scrollLeft = d.left - dx;
  }
  function release(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d?.moved) {
      drag.current = null;
      return;
    }
    const el = e.currentTarget;
    // Settle on the next week over once the drag passes a fifth of one, else back on the week it started on
    const page = el.clientWidth;
    const from = Math.round(d.left / page);
    const moved = (el.scrollLeft - d.left) / page;
    const to = Math.abs(moved) > 0.2 ? from + Math.sign(moved) * Math.max(1, Math.round(Math.abs(moved))) : from;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: Math.max(0, Math.min(weeks.length - 1, to)) * page, behavior: calm ? "auto" : "smooth" });
    // Snapping comes back once it has settled; back sooner, it would yank the row to the nearest week first
    const settle = () => el.classList.remove("is-dragging");
    if ("onscrollend" in el) el.addEventListener("scrollend", settle, { once: true });
    setTimeout(settle, 700);
    // The click that ends a drag lands on a day; drop it
    setTimeout(() => (drag.current = null));
  }

  return (
    <div
      className="week-scroll"
      role="group"
      aria-label="Weeks"
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onClickCapture={(e) => {
        if (drag.current?.moved) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {weeks.map((start) => (
        <ol key={start} className="week" aria-label={start === thisWeek ? "This week" : `Week of ${weekLabel(start)}`}>
          {Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((date) => {
            const due = byDate.get(date) ?? [];
            const extra = due.length - MAX_DOTS;
            const label = `${LONG.format(utc(date))}: ${due.length === 0 ? "nothing due" : `${due.length} due`}`;
            // The 1st of a month says the month over its number instead of the weekday, so a swiped-to week
            // still tells you when it is
            const first = date.endsWith("-01");
            return (
              <li key={date}>
                <button
                  type="button"
                  className={[
                    "week-day",
                    date === today && "is-today",
                    date < today && "is-past",
                    inHellWeek(date) && "is-hell",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  aria-label={label}
                  aria-current={date === today ? "date" : undefined}
                  onClick={() => onPick(date)}
                >
                  <span className={`week-name${first ? " is-month" : ""}`} aria-hidden="true">
                    {first ? MONTH.format(utc(date)) : WEEKDAY.format(utc(date))}
                  </span>
                  <span className="week-num" aria-hidden="true">
                    {utc(date).getUTCDate()}
                  </span>
                  <span className="week-dots" aria-hidden="true">
                    {due.slice(0, MAX_DOTS).map((d, i) => (
                      <Dot
                        key={d.id ?? i}
                        color={courseColors[courseLabel(d)]}
                        className={d.done ? "is-done" : undefined}
                      />
                    ))}
                    {extra > 0 && <span className="week-more">+{extra}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      ))}
    </div>
  );
}

export default WeekStrip;
