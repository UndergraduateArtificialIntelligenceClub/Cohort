import type { Deadline } from "../types";
import { refreshQuestsReady } from "./coins";
import { isPersonal, normalizeCourse } from "./courses";
import { supabase } from "./supabase";
import { termOf, type Term } from "./wrapped";

// How many courses someone is taking each term, and how many of them are on the calendar: "2 of 5 Winter 2027
// courses added". People take different numbers, so the app asks once a course of that term is saved
// (components/SavedPopup.tsx) instead of guessing, and the calendar shows the count until they're all in
// (components/CourseCount.tsx). The "Add all your courses" starter quest pays when they are.
// The table and its rules: supabase/migrations/20270117100000_starter_all_courses_reminders.sql. No UI here.

// The most anyone can pick. Same as the CHECK on term_course_counts.courses and set_term_courses(); change together.
export const MAX_COURSES = 7;

// Each term someone answered for, by its key ("2027-winter" → 5)
export type CourseCounts = Record<string, number>;

// Fails before the migration has run (no table), and callers then show nothing
export async function loadCourseCounts(): Promise<CourseCounts> {
  const { data, error } = await supabase.from("term_course_counts").select("term, courses");
  if (error) throw new Error(`Couldn't load your course count: ${error.message}`);
  return Object.fromEntries((data as { term: string; courses: number }[]).map((row) => [row.term, row.courses]));
}

export async function saveCourseCount(term: string, courses: number): Promise<void> {
  const { error } = await supabase.rpc("set_term_courses", { p_term: term, p_courses: courses });
  if (error) throw new Error(`Couldn't save that: ${error.message}`);
  // The "Add all your courses" starter quest's goal just changed, and it may be done now
  refreshQuestsReady();
}

// The courses that count as added for a term: any with a school deadline dated inside it, typed-in ones included.
// By the term's dates rather than what's still to come, so a course whose last deadline has passed still counts in
// April. Same rule as public.courses_in_term() in the migration above; change both together.
export function coursesInTerm(deadlines: Deadline[], term: Term): string[] {
  // course !== null is isPersonal() turned around, written out so TypeScript knows it's a string
  const courses = deadlines.flatMap((d) =>
    d.course !== null && d.date >= term.start && d.date <= term.end ? [normalizeCourse(d.course)] : []
  );
  return [...new Set(courses)].filter(Boolean).sort();
}

// The term a save was mostly for, by its school deadlines (a syllabus from December can have a final in January).
// Null when it had none, like a calendar file of personal items.
export function termOfSave(deadlines: { course: string | null; date: string }[]): Term | null {
  const counts = new Map<string, { term: Term; n: number }>();
  for (const d of deadlines) {
    if (isPersonal(d) || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) continue;
    const term = termOf(d.date);
    const seen = counts.get(term.key);
    counts.set(term.key, { term, n: (seen?.n ?? 0) + 1 });
  }
  // The most deadlines wins; a tie goes to the later term, the one being set up
  const best = [...counts.values()].sort((a, b) => b.n - a.n || b.term.start.localeCompare(a.term.start))[0];
  return best?.term ?? null;
}

// The term a key names, or null for one that isn't a term key
const FIRST_MONTH: Record<string, string> = { winter: "01", summer: "05", fall: "09" };
export function termFromKey(key: string): Term | null {
  const match = /^(\d{4})-(winter|summer|fall)$/.exec(key);
  return match ? termOf(`${match[1]}-${FIRST_MONTH[match[2]]}-01`) : null;
}

export type CourseProgress = { term: Term; goal: number; added: string[] };

// What the calendar's card shows: the earliest term someone answered for that isn't over, isn't full yet and wasn't
// closed on this device. Null when there's nothing to show.
export function openCourseCount(counts: CourseCounts, deadlines: Deadline[], today: string): CourseProgress | null {
  const open = Object.entries(counts)
    .flatMap(([key, goal]) => {
      const term = termFromKey(key);
      return term && term.end >= today && !countClosed(key) ? [{ term, goal, added: coursesInTerm(deadlines, term) }] : [];
    })
    .filter((p) => p.added.length < p.goal)
    .sort((a, b) => a.term.start.localeCompare(b.term.start));
  return open[0] ?? null;
}

// ---------- Closing the card ----------
// Remembered on this device for that term only, so next term's count shows again

const CLOSED_KEY = "cohort:course-count-closed:";

function countClosed(term: string): boolean {
  try {
    return localStorage.getItem(CLOSED_KEY + term) !== null;
  } catch {
    return false; // storage blocked: the card shows, which is harmless
  }
}

export function closeCourseCount(term: string): void {
  try {
    localStorage.setItem(CLOSED_KEY + term, "1");
  } catch {
    // Storage blocked: it closes for this visit only
  }
}
