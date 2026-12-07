import type { Deadline } from "../types";
import { isPersonal } from "./courses";
import { addDays, bySchedule, daysUntil, inEdmonton, isFinalExam, isSatExam, WEEK_START } from "./planner";
import { examsOverOn, termOf, WRAPPED_MIN, type Term } from "./wrapped";

// What ticking a deadline done gives back: the on-time streak, the term bar and the line that pops up. No UI here;
// components/TermProgress.tsx and components/DoneToast.tsx draw these, and Calendar.tsx decides when.
// Like term wrapped, only school deadlines count. Personal items have no due-ness to keep up with.

// ---------- On time ----------

// Ticked on or before the day it was due, in Edmonton. An exam you sit counts whenever it's ticked: "How cooked are you?"
// opens 3 hours after it starts, so it's often ticked the day after. A deadline ticked before done times were
// recorded (done_at null) gets the benefit of the doubt.
// Added to Cohort after its due day (Edmonton): it couldn't have been ticked on time here, so ticking it records no
// time, which onTime() counts as on time. Someone who joins in week 6 can tick off weeks 1 to 5 without breaking
// their streak. The database decides this for the saved copy (stamp_done_at() in
// 20261215100000_tick_late_on_time.sql); this is the same rule for what's shown the moment it's ticked.
export function addedAfterDue(d: Deadline): boolean {
  return !!d.created_at && inEdmonton(d.created_at).date > d.date;
}

export function onTime(d: Deadline): boolean {
  if (!d.done) return false;
  if (!d.done_at || isSatExam(d)) return true;
  return inEdmonton(d.done_at).date <= d.date;
}

export type Streak = {
  current: number; // deadlines in a row, most recent first, ticked on time
  best: number; // the longest run ever
  ended: number; // the longest run that has since been broken: what a comeback has to beat
};

// Deadlines in due order. One that's still to come and not ticked hasn't been decided yet, so it's skipped; one
// that's past and not ticked, or ticked late, starts the count again. Two due at the same moment: the missed one
// counts as first, so the student gets the benefit of the doubt, and the order never depends on load order.
// streaks_for() in 20261208100000_streak_reminders.sql counts the same way for the reminder pushes.
export function streakOf(deadlines: Deadline[], today: string): Streak {
  let current = 0;
  let best = 0;
  let ended = 0;
  const order = (a: Deadline, b: Deadline) => bySchedule(a, b) || Number(onTime(a)) - Number(onTime(b));
  for (const d of deadlines.filter((d) => !isPersonal(d)).sort(order)) {
    const decided = d.done || d.date < today;
    if (!decided) continue;
    if (onTime(d)) {
      current++;
    } else {
      ended = Math.max(ended, current);
      current = 0;
    }
    best = Math.max(best, current);
  }
  return { current, best, ended };
}

// ---------- The term bar ----------

export type TermProgress = {
  term: Term;
  items: Deadline[]; // this term's school deadlines, in due order: one bar each
  done: number;
};

// null with fewer than 5 school deadlines this term, the same bar term wrapped uses: a bar of 2 isn't a term
export function termProgress(deadlines: Deadline[], today: string): TermProgress | null {
  const term = termOf(today);
  const items = deadlines
    .filter((d) => !isPersonal(d) && d.date >= term.start && d.date <= term.end)
    .sort(bySchedule);
  if (items.length < WRAPPED_MIN) return null;
  return { term, items, done: items.filter((d) => d.done).length };
}

// ---------- Last week ----------

export type LastWeek = {
  start: string; // the Sunday it started
  items: Deadline[]; // its school deadlines, in due order
  onTime: number;
};

// Last Sunday to Saturday, for the card the first time someone opens Cohort in a week. Only when at least half
// were on time: it's a pat on the back, never a telling-off. The Sunday push says the same thing with the same
// rule (lastWeekLine() in the Edge Function's compose.ts).
export function lastWeekOf(deadlines: Deadline[], today: string): LastWeek | null {
  const thisSunday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() - WEEK_START + 7) % 7));
  const start = addDays(thisSunday, -7);
  const items = deadlines
    .filter((d) => !isPersonal(d) && d.date >= start && d.date < thisSunday)
    .sort(bySchedule);
  const onTimeCount = items.filter(onTime).length;
  if (items.length === 0 || onTimeCount * 2 < items.length) return null;
  return { start, items, onTime: onTimeCount };
}

// The card shows once a week: the Sunday of the week it was about, kept on this device
const LAST_WEEK_KEY = "cohort:last-week-seen";

export function lastWeekSeen(start: string): boolean {
  try {
    return localStorage.getItem(LAST_WEEK_KEY) === start;
  } catch {
    return false; // Storage blocked: it shows each visit, which is better than never
  }
}

export function markLastWeekSeen(start: string): void {
  try {
    localStorage.setItem(LAST_WEEK_KEY, start);
  } catch {
    // Storage blocked: see lastWeekSeen
  }
}

// ---------- The line after a tick ----------

// Streaks worth a bigger moment
const MILESTONES = [5, 10, 25, 50, 100];

export type Reward = {
  text: string;
  big: boolean; // confetti and a longer buzz
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// before: the deadlines as they were; ticked: the one just ticked, with done and done_at set. The biggest thing
// that just happened wins: the whole term, the week, an exam, a streak milestone or record, then the plain line.
export function rewardFor(before: Deadline[], ticked: Deadline, today: string): Reward {
  const after = before.map((d) => (d.id === ticked.id ? ticked : d));
  // The last thing due today, personal ones included: what the sidebar's Today shows
  const dueToday = after.filter((d) => d.date === today);
  const clearedToday = ticked.date === today && dueToday.every((d) => d.done);
  if (isPersonal(ticked)) return { text: clearedToday ? "You're clear today." : "Done.", big: false };

  const progress = termProgress(after, today);
  const inTerm = progress?.items.some((d) => d.id === ticked.id);
  if (progress && inTerm && progress.done === progress.items.length) {
    return { text: `That's all ${progress.items.length} deadlines this term. You did it.`, big: true };
  }

  // The week the grid shows as a row (Sunday to Saturday), from today on
  const weekEnd = addDays(today, 6 - ((new Date(`${today}T00:00:00Z`).getUTCDay() - WEEK_START + 7) % 7));
  const thisWeek = (d: Deadline) => !isPersonal(d) && d.date >= today && d.date <= weekEnd;
  // A week of one deadline isn't much of a week to clear
  const weekCount = after.filter(thisWeek).length;
  const nowOpen = after.filter((d) => thisWeek(d) && !d.done).length;
  if (thisWeek(ticked) && weekCount >= 2 && nowOpen === 0) {
    return { text: "Week cleared. Nothing else due until next week.", big: true };
  }

  if (isSatExam(ticked)) {
    const term = termOf(today);
    const examsLeft = after.filter((d) => isSatExam(d) && !d.done && daysUntil(d.date, today) >= 0 && d.date <= term.end).length;
    if (examsLeft > 0) return { text: `${ticked.title} done. ${plural(examsLeft, "exam")} to go.`, big: false };
    // Most syllabi say the final is "TBA", so a course with no final on the calendar probably still has one to
    // come, and "your last exam" after the last November midterm is wrong (term wrapped waits for the same
    // reason). Until exams are over, say it only when every course this term has its final on the calendar;
    // otherwise it's a plain tick and the lines below take it.
    const courses = new Set(after.filter((d) => !isPersonal(d) && d.date >= term.start && d.date <= term.end).map((d) => d.course));
    const withFinal = new Set(after.filter((d) => isFinalExam(d) && d.date >= term.start && d.date <= term.end).map((d) => d.course));
    if (today >= examsOverOn(term) || [...courses].every((c) => withFinal.has(c))) {
      return { text: `${ticked.title} done. That was your last exam.`, big: true };
    }
  }

  const was = streakOf(before, today);
  const now = streakOf(after, today);
  if (onTime(ticked) && now.current > was.current) {
    if (MILESTONES.includes(now.current)) return { text: `${now.current} on time in a row!`, big: true };
    // Only a comeback: the record is a streak that has since broken, and this tick is the first to beat it.
    // Someone who never misses is always at their best, and hearing "New best" on every tick would make it mean
    // nothing; they get the milestones above and the plain count instead.
    if (now.ended >= 3 && now.current === now.ended + 1) {
      return { text: `New best: ${now.current} on time in a row.`, big: true };
    }
    if (clearedToday && now.current >= 2) return { text: `You're clear today. ${now.current} in a row.`, big: false };
    if (now.current >= 2) return { text: `On time. ${now.current} in a row.`, big: false };
  }
  if (clearedToday) return { text: "You're clear today.", big: false };

  if (progress && inTerm) {
    const left = progress.items.length - progress.done;
    return { text: `Done. ${plural(left, "deadline")} left this term.`, big: false };
  }
  return { text: "Done. One less thing.", big: false };
}
