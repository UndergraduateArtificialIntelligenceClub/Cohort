import type { Deadline } from "../types";
import { isPersonal } from "./courses";
import { addDays, courseCount, daysUntil, isFinalExam, isSatExam, longDate, makeForecast, weekLabel, WEEK_DAYS } from "./planner";
import { streakOf, termProgress } from "./rewards";
import { termOf } from "./wrapped";
import type { Card } from "./shareCard";

// Which share cards (lib/shareCard.ts) someone has today, worked out from their own calendar: an exam they just
// ticked off, their on-time streak, hell week, the countdown to their last final, and the term so far. The Lock in
// page adds its own for a finished session. No UI here; components/ShareCards.tsx shows them.
//
// Only schoolwork counts, like everything else keyed on course (CLAUDE.md, "Personal items"), and a card names
// course codes but never a deadline: titles are typed by people, and the picture is posted in public.

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// An exam counts as "just cleared" for this long after it's ticked
const CLEARED_HOURS = 36;
// A streak worth posting
const STREAK_MIN = 3;
// "Free in" shows from this many days before the last final
const FREE_DAYS = 45;

export function momentsFrom(deadlines: Deadline[], today: string, now = Date.now()): Card[] {
  const school = deadlines.filter((d) => !isPersonal(d));
  const cards: Card[] = [];
  const progress = termProgress(school, today);

  // An exam ticked off in the last day and a half: the most recent one
  const cleared = school
    .filter((d) => d.done && d.done_at && isSatExam(d) && now - new Date(d.done_at).getTime() < CLEARED_HOURS * 3_600_000)
    .sort((a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? ""))[0];
  if (cleared?.course) {
    cards.push({
      kind: "cleared",
      label: "Exam cleared",
      eyebrow: "Cleared",
      big: cleared.course,
      note: `${cleared.category === "final" ? "Final" : "Midterm"}: done.`,
      lines: progress ? [`${progress.done} down, ${progress.items.length - progress.done} to go this term.`] : [],
    });
  }

  const streak = streakOf(school, today);
  if (streak.current >= STREAK_MIN) {
    cards.push({
      kind: "streak",
      label: "Streak",
      eyebrow: "On time",
      big: String(streak.current),
      note: "deadlines in a row.",
      lines: ["Every one ticked off on or before the day it was due."],
    });
  }

  // Hell week (the same forecast as the calendar's), else a heavy next 7 days
  const hell = makeForecast(school, today, { openOnly: true }).hell;
  if (hell) {
    const courses = [...new Set(hell.items.flatMap((d) => (d.course ? [d.course] : [])))];
    cards.push({
      kind: "hellweek",
      label: "Hell week",
      eyebrow: "Hell week",
      big: String(hell.items.length),
      note: `${hell.items.length === 1 ? "deadline" : "deadlines"} in one week.`,
      lines: [`${weekLabel(hell.start)}. Pray for me.`],
      chips: courses,
    });
  } else {
    const week = school.filter((d) => !d.done && daysUntil(d.date, today) >= 0 && daysUntil(d.date, today) < WEEK_DAYS);
    if (week.length >= 4) {
      cards.push({
        kind: "week",
        label: "This week",
        eyebrow: "This week",
        big: String(week.length),
        note: "things due in the next 7 days.",
        lines: [`Across ${plural(courseCount(week), "course")}.`],
        chips: [...new Set(week.flatMap((d) => (d.course ? [d.course] : [])))],
      });
    }
  }

  // Free: the day after the last final exam still to come this term
  const term = termOf(today);
  const finals = school.filter((d) => isFinalExam(d) && !d.done && d.date >= today && d.date <= term.end);
  const lastFinal = finals.sort((a, b) => b.date.localeCompare(a.date))[0];
  if (lastFinal && daysUntil(lastFinal.date, today) <= FREE_DAYS) {
    const days = daysUntil(addDays(lastFinal.date, 1), today);
    cards.push({
      kind: "free",
      label: "Free in",
      eyebrow: "Free in",
      big: days === 1 ? "1 day" : `${days} days`,
      note: `${plural(finals.length, "final")} to go.`,
      lines: [`Last one: ${longDate(lastFinal.date)}.`],
    });
  }

  if (progress && progress.done > 0) {
    cards.push({
      kind: "term",
      label: "Term so far",
      eyebrow: progress.term.label,
      big: `${progress.done}/${progress.items.length}`,
      note: "deadlines done.",
      lines: progress.done === progress.items.length ? ["That's all of them."] : [`${plural(progress.items.length - progress.done, "deadline")} between me and the break.`],
    });
  }

  return cards;
}
