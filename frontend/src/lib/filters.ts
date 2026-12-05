import type { Deadline } from "../types";
import { CAMPUS_LABEL } from "./campusDates";
import { courseLabel, normalizeCourse, PERSONAL_LABEL } from "./courses";

// Calendar filters (#79): hide some courses, and hide done items, to focus on what's left. No UI here:
// components/CalendarFilters.tsx draws the course chips, and Hide done is a switch on the calendar's header.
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

// "Showing 2 of 5 courses · personal hidden", or null when every course is shown. Personal isn't counted as
// a course. Only labels still on the calendar count, so a hidden course that was since deleted isn't a filter
// anymore. Hide done isn't mentioned: its switch sits right on the calendar, so it's never forgotten.
export function filterSummary(filters: Filters, labels: string[]): string | null {
  const courses = labels.filter((c) => c !== PERSONAL_LABEL);
  const hiddenCourses = courses.filter((c) => filters.hidden.includes(c)).length;
  const personalHidden = labels.includes(PERSONAL_LABEL) && filters.hidden.includes(PERSONAL_LABEL);
  const parts = [
    hiddenCourses > 0 && `Showing ${courses.length - hiddenCourses} of ${courses.length} course${courses.length === 1 ? "" : "s"}`,
    personalHidden && "personal hidden",
  ].filter((part): part is string => !!part);
  if (parts.length === 0) return null;
  // Capitalize whichever part comes first: "Personal hidden"
  parts[0] = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
  return parts.join(" · ");
}
