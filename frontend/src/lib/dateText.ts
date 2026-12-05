import { addDays, weekStart } from "./planner";

// The rules behind the deadline editor's When picker (components/DateField.tsx): the quick picks, the month grid
// and the time a new deadline starts with. No UI here.
// Dates are "YYYY-MM-DD" and times "HH:MM", like everywhere else (lib/planner.ts); day maths is whole UTC days.

const pad = (n: number) => String(n).padStart(2, "0");
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const fmt = (iso: string, options: Intl.DateTimeFormatOptions) =>
  utc(iso).toLocaleDateString("en-CA", { timeZone: "UTC", ...options });

// The same day some months on, kept inside the month: Jan 31 plus one month is Feb 28
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(Math.min(d, last))}`;
}

// "Friday, December 5", for screen readers and tooltips
export function spokenDate(iso: string): string {
  return fmt(iso, { weekday: "long", month: "long", day: "numeric" });
}

// "December 2026", the month grid's heading
export function monthTitle(month: string): string {
  return fmt(month, { month: "long", year: "numeric" });
}

// A new deadline is due at 11:59 PM until it's changed, the time most deadlines are. Saved ones
// keep what they have, and no time at all still means the syllabus didn't say.
export const DEFAULT_TIME = "23:59";

// ---------- Quick picks ----------
// Today, Tomorrow, then the next three days by their short names ("Sun"), so they fit on one line
export function quickDays(today: string): { name: string; date: string }[] {
  const named = [2, 3, 4].map((n) => {
    const date = addDays(today, n);
    return { name: fmt(date, { weekday: "short" }), date };
  });
  return [{ name: "Today", date: today }, { name: "Tomorrow", date: addDays(today, 1) }, ...named];
}

// ---------- Month grid ----------
// The first of a day's month
export const monthOf = (iso: string) => `${iso.slice(0, 7)}-01`;

// The month's weeks as rows of seven days, starting on the calendar's first weekday. Days from the months
// either side are null, so the grid only shows this month.
export function monthWeeks(month: string): (string | null)[][] {
  const first = monthOf(month);
  const next = addMonths(first, 1);
  const weeks: (string | null)[][] = [];
  for (let start = weekStart(first); start < next; start = addDays(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => (d >= first && d < next ? d : null)));
  }
  return weeks;
}
