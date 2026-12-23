import type { Deadline } from "../types";
import { addDays, isSatExam } from "./planner";

// The calendar's Month, Week and Day views (pages/Calendar.tsx). Week and Day have the hours down the side. No UI
// here: only which things sit at an hour, how tall they're drawn, and which view this device was left on.

export type GridView = "month" | "week" | "day";

// FullCalendar's names for them
export const FC_VIEW: Record<GridView, string> = { month: "dayGridMonth", week: "timeGridWeek", day: "timeGridDay" };

// School work due at 10 PM or later is handed in online at the end of the day, the same line isSatExam
// (lib/planner.ts) and the exam polls draw. Down at the bottom of the hours it would be off screen for most of the
// day, which is the worst place for the commonest kind of deadline.
const END_OF_DAY = "22:00";

// Whether Week and Day draw this at its hour. Anything else goes in the row above the hours: no time at all (null
// is "the syllabus didn't say", never 11:59 PM), or school work due at the end of the day. A personal item with a
// time is something that happens then, however late.
export function atAnHour(d: Deadline): boolean {
  if (!d.time) return false;
  return d.course === null || d.time < END_OF_DAY;
}

// How long a thing at an hour is drawn. Cohort only knows when it starts or is due, not how long it runs, so these
// are just big enough to read: an hour for something you go to, half an hour for something due then.
const GO_TO_MINUTES = 60;
const DUE_MINUTES = 30;
export const SESSION_MINUTES = GO_TO_MINUTES;

export function blockMinutes(d: Deadline): number {
  return d.course === null || isSatExam(d) ? GO_TO_MINUTES : DUE_MINUTES;
}

const pad = (n: number) => String(n).padStart(2, "0");

// "2026-12-22T15:30:00": a day and an "HH:MM" as FullCalendar reads them, with no time zone, so the time is drawn
// as written wherever the device is (a deadline's time is Edmonton's clock, never converted)
export function wallClock(date: string, time: string): string {
  return `${date}T${time}:00`;
}

// When a block that starts at `time` and lasts `minutes` ends, stopping at midnight so it stays in its own day
export function blockEnd(date: string, time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const end = Math.min(h * 60 + m + minutes, 24 * 60);
  return end === 24 * 60 ? `${addDays(date, 1)}T00:00:00` : wallClock(date, `${pad(Math.floor(end / 60))}:${pad(end % 60)}`);
}

// "15:30" from one of FullCalendar's dates, which hold the calendar's own clock in the device's local fields
export function clockOf(at: Date): string {
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

// A link can ask for one: /?view=week (the theme check opens Week this way to measure it in every theme)
export function askedGridView(): GridView | null {
  const asked = new URLSearchParams(window.location.search).get("view");
  return asked === "month" || asked === "week" || asked === "day" ? asked : null;
}

// ---------- Which view computers were left on ----------
// Phones keep opening on List (pages/Calendar.tsx), where the next thing due is.
const VIEW_KEY = "cohort:calendar-view";

export function loadGridView(): GridView {
  try {
    const kept = localStorage.getItem(VIEW_KEY);
    return kept === "week" || kept === "day" ? kept : "month";
  } catch {
    return "month";
  }
}

export function saveGridView(view: GridView): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Storage blocked: it just isn't remembered
  }
}
