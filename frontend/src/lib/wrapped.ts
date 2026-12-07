import type { Deadline } from "../types";
import { isPersonal } from "./courses";
import {
  addDays,
  bySchedule,
  courseCount,
  daysUntil,
  inEdmonton,
  isFinalExam,
  isSatExam,
  longDate,
  weekLabel,
  weekStart,
  weightOf,
} from "./planner";
import { streakOf } from "./rewards";
import { loadChats } from "./studyBuddy";
import { supabase } from "./supabase";

// Term wrapped: an end-of-term summary of your own calendar ("you survived 41 deadlines"), with a picture to
// share. pages/Wrapped.tsx draws it. Everything is worked out here, in the browser, from your own data; nothing
// about anyone else is used. The shared picture shows the person's own course codes, never anyone else's data.
// "Your wrapped is ready" is also sent as a notification: pending_wrapped in
// supabase/migrations/20261203150000_more_notifications.sql uses the same term rule. Keep the two the same.

// ---------- Terms ----------

export type Term = {
  key: string; // "2026-fall"
  label: string; // "Fall 2026"
  start: string; // "2026-09-01"
  end: string; // "2026-12-31"
};

// Winter is January to April, Spring/Summer May to August, Fall September to December.
// Same as public.term_of() in the migration above.
const TERMS = [
  { slug: "winter", name: "Winter", first: 1, last: 4 },
  { slug: "summer", name: "Spring/Summer", first: 5, last: 8 },
  { slug: "fall", name: "Fall", first: 9, last: 12 },
];

const pad = (n: number) => String(n).padStart(2, "0");

export function termOf(iso: string): Term {
  const [year, month] = iso.split("-").map(Number);
  const term = TERMS.find((t) => month >= t.first && month <= t.last)!;
  // Day 0 of the next month is the last day of this one
  const lastDay = new Date(Date.UTC(year, term.last, 0)).getUTCDate();
  return {
    key: `${year}-${term.slug}`,
    label: `${term.name} ${year}`,
    start: `${year}-${pad(term.first)}-01`,
    end: `${year}-${pad(term.last)}-${pad(lastDay)}`,
  };
}

// The 25th of the term's last month: exams are over by then, whether or not the finals made it onto the calendar
export const examsOverOn = (term: Term) => `${term.end.slice(0, 8)}25`;

// Under this many school deadlines there isn't a term to sum up
export const WRAPPED_MIN = 5;

const schoolIn = <T extends Deadline>(deadlines: T[], term: Term) =>
  deadlines.filter((d) => !isPersonal(d) && d.date >= term.start && d.date <= term.end);

// The term whose wrapped is open today, or null. Same rule as pending_wrapped in the database:
//   - the term is the one a week ago was in, so it stays open for the first week of the next term
//   - it's the 8th of the term's last month or later (nobody's term is over in October)
//   - you have 5 or more school deadlines in it, and the last one has passed
//   - one of them is a final exam, or it's the 25th of the term's last month or later
export function wrappedTerm(deadlines: Deadline[], today: string): Term | null {
  const { term, earliest, withoutFinal } = wrappedOpening(today);
  if (today < earliest) return null;
  const mine = schoolIn(deadlines, term);
  if (mine.length < WRAPPED_MIN || mine.some((d) => d.date >= today)) return null;
  // No final exam on the calendar usually means it just wasn't added (most syllabi say "TBA"), and "you
  // survived!" two weeks before finals is wrong. So without one, wait until exams are over: the 25th.
  if (!mine.some(isFinalExam) && today < withoutFinal) return null;
  return term;
}

// The term wrappedTerm looks at today and its two dates, so the "isn't ready yet" page can say them (#55b)
export function wrappedOpening(today: string) {
  const term = termOf(addDays(today, -7));
  return { term, earliest: `${term.end.slice(0, 8)}08`, withoutFinal: examsOverOn(term) };
}

// ---------- The numbers ----------

// A deadline with when it was ticked done (supabase/migrations/20261203130000_done_at.sql).
// null for ones never ticked, and for ones ticked before that was recorded.
export type WrappedDeadline = Deadline & { done_at?: string | null };

// What only the database knows
export type WrappedExtras = {
  cooked: number[]; // your "How cooked are you?" answers this term, 1 to 5
  buddies: number; // study buddies you matched with this term and still have
  helped: number; // classmates who used a syllabus you shared this term
};

export type Wrapped = {
  term: Term;
  survived: number; // school deadlines that have passed
  courses: number;
  courseNames: string[]; // the school courses with deadlines this term, sorted (never personal items)
  exams: number; // midterms and finals you sat, not a "Final project" or a take-home (isSatExam in lib/planner.ts)
  heaviest: { start: string; due: number; courses: number } | null; // the week with the most weight due
  busiestDay: { date: string; due: number } | null; // only when 3 or more landed on one day
  // Every week from the first deadline's to the last one's, empty weeks included, each with its deadlines' courses
  // in due order: the week-by-week dots, one per deadline in its course's color
  weeks: { start: string; courses: string[] }[];
  ticked: number;
  // The next four only count deadlines whose done time is known
  timed: number;
  lastMinute: number; // ticked on the day it was due, or after
  early: number; // ticked 2 or more days before
  nightOwl: number; // ticked between midnight and 5 AM
  style: string | null; // a name for how you work, once there's enough to go on
  bestStreak: number; // the most deadlines in a row ticked on time this term (lib/rewards.ts)
  cookedAnswers: number;
  cookedTimes: number; // answered "Cooked" or "IT'S GENUINELY WRAPS"
  buddies: number;
  helped: number;
};

// A longest streak under this isn't worth a card or a line on the picture
export const STREAK_MIN = 3;

// Fewer timed deadlines than this and "your style" would be a guess
const STYLE_MIN = 5;

// Only deadlines before today count, so a preview part-way through a term sums up the term so far
export function makeWrapped(deadlines: WrappedDeadline[], term: Term, today: string, extras: WrappedExtras): Wrapped {
  const mine = schoolIn(deadlines, term).filter((d) => d.date < today);

  const weeks = new Map<string, { load: number; items: WrappedDeadline[] }>();
  const days = new Map<string, number>();
  for (const d of mine) {
    const week = weeks.get(weekStart(d.date)) ?? { load: 0, items: [] };
    week.load += weightOf(d);
    week.items.push(d);
    weeks.set(weekStart(d.date), week);
    days.set(d.date, (days.get(d.date) ?? 0) + 1);
  }
  // Earliest wins a tie, like the calendar's hell week
  const [heavyStart, heavy] = [...weeks.entries()].sort((a, b) => b[1].load - a[1].load || a[0].localeCompare(b[0]))[0] ?? [];
  const [busyDate, busyCount] = [...days.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? [];

  const weekList: Wrapped["weeks"] = [];
  if (mine.length > 0) {
    const byDue = [...mine].sort(bySchedule);
    const last = weekStart(byDue[byDue.length - 1].date);
    for (let start = weekStart(byDue[0].date); start <= last; start = addDays(start, 7)) {
      weekList.push({ start, courses: [] });
    }
    for (const d of byDue) {
      if (d.course !== null) weekList[daysUntil(weekStart(d.date), weekList[0].start) / 7].courses.push(d.course);
    }
  }

  const timed = mine.filter((d) => d.done && d.done_at);
  let lastMinute = 0;
  let early = 0;
  let nightOwl = 0;
  for (const d of timed) {
    const when = inEdmonton(d.done_at!);
    const daysEarly = daysUntil(d.date, when.date);
    if (daysEarly <= 0) lastMinute++;
    if (daysEarly >= 2) early++;
    if (when.hour < 5) nightOwl++;
  }
  const style =
    timed.length < STYLE_MIN
      ? null
      : lastMinute * 2 >= timed.length
        ? "Last-minute legend"
        : early * 2 >= timed.length
          ? "Early finisher"
          : "Right on time";

  return {
    term,
    survived: mine.length,
    courses: courseCount(mine),
    courseNames: [...new Set(mine.flatMap((d) => (d.course === null ? [] : [d.course])))].sort(),
    exams: mine.filter(isSatExam).length,
    heaviest:
      heavyStart && heavy && heavy.items.length >= 3
        ? { start: heavyStart, due: heavy.items.length, courses: courseCount(heavy.items) }
        : null,
    busiestDay: busyDate && busyCount && busyCount >= 3 ? { date: busyDate, due: busyCount } : null,
    weeks: weekList,
    ticked: mine.filter((d) => d.done).length,
    timed: timed.length,
    lastMinute,
    early,
    nightOwl,
    style,
    bestStreak: streakOf(mine, today).best,
    cookedAnswers: extras.cooked.length,
    cookedTimes: extras.cooked.filter((answer) => answer >= 4).length,
    buddies: extras.buddies,
    helped: extras.helped,
  };
}

// ---------- In words ----------
// The same words on the page and on the shared picture. Worded so they read right from either side: the person
// looking at their own page, and a friend looking at the picture they posted.

export type Fact = { key: string; label: string; value: string; detail: string };

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

// The numbers under the big one, in the order they're worth telling. Each shows only when there's something to say.
export function wrappedFacts(w: Wrapped): Fact[] {
  const facts: Fact[] = [];
  if (w.heaviest) {
    const { due, courses } = w.heaviest;
    facts.push({
      key: "week",
      label: "Biggest week",
      value: weekLabel(w.heaviest.start),
      detail: courses === 1 ? `${due} due in one course` : `${due} due across ${courses} courses`,
    });
  }
  if (w.busiestDay) {
    facts.push({ key: "day", label: "Busiest day", value: longDate(w.busiestDay.date), detail: `${w.busiestDay.due} due that day` });
  }
  if (w.ticked > 0) {
    facts.push({
      key: "ticked",
      label: "Ticked done",
      value: `${Math.round((w.ticked / w.survived) * 100)}%`,
      detail: `${w.ticked} of ${w.survived}`,
    });
  }
  if (w.bestStreak >= STREAK_MIN) {
    facts.push({ key: "streak", label: "On time in a row", value: String(w.bestStreak), detail: "Longest streak" });
  }
  if (w.exams > 0) {
    facts.push({ key: "exams", label: plural(w.exams, "Exam written", "Exams written"), value: String(w.exams), detail: "Midterms and finals" });
  }
  if (w.cookedAnswers > 0) {
    facts.push({
      key: "cooked",
      label: plural(w.cookedTimes, "Time cooked", "Times cooked"),
      value: String(w.cookedTimes),
      detail: `In ${w.cookedAnswers} ${plural(w.cookedAnswers, "exam poll", "exam polls")}`,
    });
  }
  if (w.buddies > 0) {
    facts.push({ key: "buddies", label: plural(w.buddies, "Study buddy", "Study buddies"), value: String(w.buddies), detail: "Met this term" });
  }
  if (w.helped > 0) {
    facts.push({
      key: "helped",
      label: plural(w.helped, "Classmate helped", "Classmates helped"),
      value: String(w.helped),
      detail: "Used a shared syllabus",
    });
  }
  if (w.nightOwl > 0) {
    facts.push({ key: "night", label: "After midnight", value: String(w.nightOwl), detail: "Ticked between 12 and 5 AM" });
  }
  return facts;
}

// How you get things done, with what it's based on
export function styleDetail(w: Wrapped): string | null {
  if (!w.style) return null;
  const share = (n: number) => Math.round((n / w.timed) * 100);
  if (w.style === "Last-minute legend") return `${share(w.lastMinute)}% ticked on the day they were due`;
  if (w.style === "Early finisher") return `${share(w.early)}% ticked 2 or more days early`;
  return "Not last minute, not way early";
}

// ---------- Supabase ----------

const COLUMNS = "id, done, course, title, date, time, category, source_text, weight";

// All my deadlines, with their done times. Before the done_at migration has run the column doesn't exist, so
// fall back to loading without it: wrapped still works, just without the timing numbers.
export async function loadWrappedDeadlines(): Promise<WrappedDeadline[]> {
  const withTimes = await supabase.from("deadlines").select(`${COLUMNS}, done_at`).order("date");
  if (!withTimes.error) return withTimes.data as WrappedDeadline[];
  const { data, error } = await supabase.from("deadlines").select(COLUMNS).order("date");
  if (error) throw new Error(`Couldn't load your deadlines: ${error.message}`);
  return data as WrappedDeadline[];
}

// The extras are nice to have. Any that can't be loaded (a migration not run yet) just count as nothing.
export async function loadWrappedExtras(term: Term): Promise<WrappedExtras> {
  const inTerm = (iso: string) => iso >= term.start && iso <= term.end;

  const cooked = supabase
    .from("cooked_votes")
    .select("answer")
    // Not the "How ready are you?" answers, which share the table
    .eq("kind", "cooked")
    .gte("exam_date", term.start)
    .lte("exam_date", term.end)
    .then(({ data }) => (data ?? []).map((row) => row.answer as number));

  // Study buddies met in a course this term. Friends from invite links (no course) aren't counted: wrapped's
  // numbers are about courses.
  const buddies = loadChats()
    .then((chats) => chats.filter((chat) => chat.course !== null && inTerm(inEdmonton(chat.created_at).date)).length)
    .catch(() => 0);

  const helped = supabase.auth.getSession().then(async ({ data: session }) => {
    const me = session.session?.user.id;
    if (!me) return 0;
    const { data } = await supabase
      .from("shared_syllabi")
      .select("use_count")
      .eq("uploaded_by", me)
      .gte("last_deadline", term.start)
      .lte("last_deadline", term.end);
    return (data ?? []).reduce((sum, row) => sum + (row.use_count as number), 0);
  });

  const [cookedAnswers, buddyCount, helpedCount] = await Promise.all([cooked, buddies, helped]);
  return { cooked: cookedAnswers, buddies: buddyCount, helped: helpedCount };
}

// ---------- "Your wrapped is ready" on the calendar, closed once per term in this browser ----------
const CLOSED_KEY = "cohort:wrapped:closed:";

export function wrappedCardClosed(term: Term): boolean {
  try {
    return localStorage.getItem(CLOSED_KEY + term.key) !== null;
  } catch {
    return false;
  }
}

export function closeWrappedCard(term: Term): void {
  try {
    localStorage.setItem(CLOSED_KEY + term.key, "1");
  } catch {
    // Storage blocked: the card just comes back next visit
  }
}
