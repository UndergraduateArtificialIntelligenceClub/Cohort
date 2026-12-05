import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Deadline } from "../types";
import { courseLabel } from "../lib/courses";
import { addDays, longDate, timeLabel, WEEK_START } from "../lib/planner";
import { addMonths, DEFAULT_TIME, monthOf, monthTitle, monthWeeks, quickDays, spokenDate } from "../lib/dateText";
import { reveal } from "../lib/reveal";
import ValueRow from "./ValueRow";
import TimeWheel from "./TimeWheel";
import { IconCalendar, IconChevronLeft, IconChevronRight, IconPlus } from "./Icons";
import { Button, Dot, IconButton } from "./ui";

// The deadline editor's When row (components/DeadlineEditor.tsx): the day and the time together, "Fri, Dec 5 ·
// 11:59 PM". It opens one picker in place: the month (with a line of quick picks over it, and dots for how busy
// each day is) and the time wheel (components/TimeWheel.tsx) right beside it, as one piece; stacked on phones.
// Both change the value as they're used; Done or the row itself closes it.
// The time is optional, since a deadline without one means the syllabus didn't say. With no time the wheel isn't
// drawn at all (a dimmed 11:59 PM looked like a value): "Add a time" sits in its place and gives 11:59 PM, and
// No time under the wheel takes it away again. Rules: lib/dateText.ts.

type Props = {
  date: string;
  time: string | null;
  // What the time means, for screen readers: when it's due, when an exam starts, or nothing for a personal item
  word: "Due" | "Starts" | null;
  today: string;
  onDate: (date: string) => void;
  onTime: (time: string | null) => void;
  // Everything already on the calendar, for the dots under each day. The one being edited is left out.
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  selfId?: string;
  open: boolean;
  onToggle: () => void;
  error?: string;
};

export function WhenField({
  date,
  time,
  word,
  today,
  onDate,
  onTime,
  deadlines,
  courseColors,
  selfId,
  open,
  onToggle,
  error,
}: Props) {
  const hasTime = time !== null;
  const slot = useRef<HTMLDivElement>(null);
  // Set when Add a time or No time is pressed: the button just pressed is gone once it's drawn, so the keyboard
  // goes on from what took its place (the hour, or Add a time), and a wheel that grew below the screen is brought up
  const swapped = useRef(false);

  useLayoutEffect(() => {
    if (!swapped.current || !slot.current) return;
    swapped.current = false;
    slot.current.querySelector<HTMLElement>(hasTime ? ".tw-col" : ".wp-add")?.focus({ preventScroll: true });
    if (hasTime) reveal(slot.current);
  }, [hasTime]);

  // Not a morph (lib/morph.ts): while one runs, the page's picture takes the scroll, so the first turn of a wheel
  // that was just added would be lost. The wheel fades in on its own instead (.tw in index.css).
  function setHasTime(on: boolean) {
    swapped.current = true;
    onTime(on ? DEFAULT_TIME : null);
  }

  const value = date ? (
    <>
      {word && <span className="sr-only">{word} </span>}
      {longDate(date)}
      {time && (
        <>
          <span aria-hidden="true">·</span>
          <span className="sr-only">at</span>
          {timeLabel(time)}
        </>
      )}
    </>
  ) : (
    "Choose"
  );
  return (
    <ValueRow
      icon={<IconCalendar size={16} />}
      label="When"
      value={value}
      empty={!date}
      open={open}
      onToggle={onToggle}
      error={error}
    >
      <div className="wp">
        <DatePicker
          value={date}
          today={today}
          deadlines={deadlines.filter((d) => !selfId || d.id !== selfId)}
          courseColors={courseColors}
          onPick={onDate}
        />
        <div ref={slot} className={`wp-time${hasTime ? "" : " is-off"}`}>
          {hasTime ? (
            <TimeWheel value={time} onChange={onTime} />
          ) : (
            <button type="button" className="wp-add" onClick={() => setHasTime(true)}>
              <IconPlus size={16} />
              Add a time
            </button>
          )}
          <div className="wp-foot">
            {hasTime && (
              <button type="button" className="wp-none" onClick={() => setHasTime(false)}>
                No time
              </button>
            )}
            <Button size="sm" className="wp-done" onClick={onToggle}>
              Done
            </Button>
          </div>
        </div>
      </div>
    </ValueRow>
  );
}

// ---------- The day ----------

// Past this many dots a day says "+" instead, like the week strip
const MAX_DOTS = 3;
// The grid's weekday initials, starting on the calendar's first weekday (Jan 4, 1970 was a Sunday)
const WEEKDAY = new Intl.DateTimeFormat("en-CA", { weekday: "narrow", timeZone: "UTC" });
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => WEEKDAY.format(new Date(Date.UTC(1970, 0, 4 + WEEK_START + i))));

type DateProps = {
  value: string;
  today: string;
  deadlines: Deadline[];
  courseColors: Record<string, string>;
  onPick: (date: string) => void;
};

function DatePicker({ value, today, deadlines, courseColors, onPick }: DateProps) {
  // The day that has keyboard focus in the grid (one tab stop for the whole month), and the month it's in
  const [focusDay, setFocusDay] = useState(value || today);
  // A quick pick in another month turns the grid to it
  const [picked, setPicked] = useState(value);
  if (value !== picked) {
    setPicked(value);
    if (value && monthOf(value) !== monthOf(focusDay)) setFocusDay(value);
  }
  const month = monthOf(focusDay);
  const grid = useRef<HTMLDivElement>(null);
  // Set by the arrow keys, so the new day gets focus once it's drawn (it may be in another month)
  const moveFocus = useRef(false);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-pick="${focusDay}"]`)?.focus();
  }, [focusDay]);

  function onGridKey(e: KeyboardEvent) {
    const weekday = (new Date(`${focusDay}T00:00:00Z`).getUTCDay() - WEEK_START + 7) % 7;
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(focusDay, -1),
      ArrowRight: () => addDays(focusDay, 1),
      ArrowUp: () => addDays(focusDay, -7),
      ArrowDown: () => addDays(focusDay, 7),
      PageUp: () => addMonths(focusDay, -1),
      PageDown: () => addMonths(focusDay, 1),
      Home: () => addDays(focusDay, -weekday),
      End: () => addDays(focusDay, 6 - weekday),
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    moveFocus.current = true;
    setFocusDay(move());
  }

  // How many are due each day of this month, with their course colors
  const due = new Map<string, Deadline[]>();
  for (const d of deadlines) {
    if (monthOf(d.date) !== month) continue;
    due.set(d.date, [...(due.get(d.date) ?? []), d]);
  }

  return (
    <div className="dp">
      <div className="dp-quick" role="group" aria-label="Quick picks">
        {quickDays(today).map(({ name, date }) => (
          <button
            key={date}
            type="button"
            className="dp-pick"
            aria-pressed={value === date}
            aria-label={`${name}, ${spokenDate(date)}`}
            onClick={() => onPick(date)}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="dp-head">
        <h3 className="dp-title" aria-live="polite">
          {monthTitle(month)}
        </h3>
        <IconButton label="Previous month" onClick={() => setFocusDay(addMonths(month, -1))}>
          <IconChevronLeft />
        </IconButton>
        <IconButton label="Next month" onClick={() => setFocusDay(addMonths(month, 1))}>
          <IconChevronRight />
        </IconButton>
      </div>
      <div className="dp-grid" role="group" aria-label={monthTitle(month)} ref={grid} onKeyDown={onGridKey}>
        {WEEKDAYS.map((name, i) => (
          <span key={i} className="dp-wd" aria-hidden="true">
            {name}
          </span>
        ))}
        {monthWeeks(month)
          .flat()
          .map((date, i) => {
            if (!date) return <span key={`e${i}`} aria-hidden="true" />;
            const items = due.get(date) ?? [];
            const more = items.length - MAX_DOTS;
            return (
              <button
                key={date}
                type="button"
                data-pick={date}
                className={["dp-day", date === today && "is-today", date < today && "is-past"]
                  .filter(Boolean)
                  .join(" ")}
                aria-pressed={date === value}
                aria-current={date === today ? "date" : undefined}
                aria-label={`${spokenDate(date)}${items.length ? `, ${items.length} due` : ""}`}
                tabIndex={date === focusDay ? 0 : -1}
                onFocus={() => setFocusDay(date)}
                onClick={() => onPick(date)}
              >
                <span className="dp-num">{Number(date.slice(8))}</span>
                <span className="dp-dots" aria-hidden="true">
                  {items.slice(0, MAX_DOTS).map((d, n) => (
                    <Dot
                      key={d.id ?? n}
                      color={courseColors[courseLabel(d)]}
                      className={d.done ? "is-done" : undefined}
                    />
                  ))}
                  {more > 0 && <span className="dp-more">+</span>}
                </span>
              </button>
            );
          })}
      </div>
    </div>
  );
}
