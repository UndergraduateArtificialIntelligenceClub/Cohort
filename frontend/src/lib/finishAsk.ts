import type { Deadline } from "../types";
import { isPersonal } from "./courses";
import { bySchedule, daysUntil } from "./planner";
import { termOf } from "./wrapped";

// "Did you finish?" answers of "No" are kept in this browser, so each late deadline is asked about once.
// Used by the desktop sidebar (components/CalendarSidebar.tsx) and the phone list (components/AgendaList.tsx).
const DISMISSED_KEY = "cohort:did-you-finish:dismissed";

export function loadDismissed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

export function saveDismissed(ids: Set<string>) {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage blocked: the question just comes back next visit
  }
}

// Everything late, for the "N late" list someone opens on purpose to tick off what they finished: unfinished school
// deadlines due before today, this term, most recent first. "Did you finish?" and the sidebar's Overdue rows only
// ask about the last ASK_DAYS (lib/planner.ts) so old ones never pile up on their own; this list is where the rest
// can still be found, including ones answered "No". Personal items aren't late, they just happened. Last term's
// leftovers stay out: a new term shouldn't open with a pile from the one before.
export function lateThisTerm(deadlines: Deadline[], today: string): Deadline[] {
  const start = termOf(today).start;
  return deadlines
    .filter((d) => !d.done && !isPersonal(d) && d.date >= start && daysUntil(d.date, today) < 0)
    .sort((a, b) => bySchedule(b, a));
}
