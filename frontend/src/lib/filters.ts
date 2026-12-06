import type { Deadline } from "../types";
import { CAMPUS_LABEL } from "./campusDates";
import { courseLabel, normalizeCourse, PERSONAL_LABEL } from "./courses";

// Calendar filters (#79): hide some courses, and hide done items, to focus on what's left. No UI here:
// components/CalendarFilters.tsx draws the Courses button, and Hide done is a switch on the calendar's header.
// Kept in this browser, so they survive a refresh, and cleared on logout because they name the
// person's courses. Course colors always come from every course.

export type Filters = {
  // courseLabels that are switched off, so "Personal" can be hidden too. New courses start shown.
  // "U of A dates" (lib/campusDates.ts) is switched off through this list as well.
  hidden: string[];
  hideDone: boolean;
};

const NO_FILTERS: Filters = { hidden: [], hideDone: false };

const KEY = "cohort:calendar-filters";

export function loadFilters(): Filters {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return {
      // Saved before "CMPUT174" became "CMPUT 174"? Normalize, so a hidden course stays hidden
      hidden: Array.isArray(saved?.hidden)
        ? saved.hidden
            .filter((c: unknown) => typeof c === "string")
            .map((c: string) => (c === PERSONAL_LABEL || c === CAMPUS_LABEL ? c : normalizeCourse(c)))
        : [],
      hideDone: saved?.hideDone === true,
    };
  } catch {
    return NO_FILTERS;
  }
}

export function saveFilters(filters: Filters) {
  try {
    localStorage.setItem(KEY, JSON.stringify(filters));
  } catch {
    // Storage blocked: the filters just reset next visit
  }
}

// On logout, so the next person to log in on this browser doesn't see the last one's course names
export function clearFilters() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: nothing was kept either
  }
}

export function toggleCourse(filters: Filters, course: string): Filters {
  const hidden = filters.hidden.includes(course) ? filters.hidden.filter((c) => c !== course) : [...filters.hidden, course];
  return { ...filters, hidden };
}

export function applyFilters(deadlines: Deadline[], filters: Filters): Deadline[] {
  return deadlines.filter((d) => !filters.hidden.includes(courseLabel(d)) && !(filters.hideDone && d.done));
}
