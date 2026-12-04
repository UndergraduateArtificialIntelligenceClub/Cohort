import { addDays, daysUntil } from "./planner";

// University-wide dates every U of A student has: add/drop, reading week, the withdrawal deadline, finals.
// They sit on the calendar in grey next to a student's own deadlines, so nobody has to look them up. No UI here.
//
// They are NOT deadlines: they can't be ticked, moved or deleted, they're the same for everyone, and nothing
// counts them (not the sidebar, hell week, reminders or term wrapped). That's why they live in this file and
// not in the deadlines table.
//
// Where they come from: the University of Alberta Calendar's "Academic Schedule" and the Registrar's
// "Registration Dates and Deadlines" page, for standard 13-week classes. Add each new term's dates here before
// it starts, copied from those pages and checked by a person. Never guess one: a wrong withdrawal deadline
// costs someone a W or a term's fees. Faculties can differ, which the note under each date says.

export type CampusDate = {
  date: string; // "YYYY-MM-DD", or the first day when it runs over several
  end?: string; // the last day, when it runs over several
  title: string; // short, it has to fit in a calendar cell
  detail: string; // one plain sentence on what it means for a student
};

// Shown with every date
export const CAMPUS_SOURCE = "From the U of A's academic schedule. Some faculties and programs have their own dates.";

// The filter chip's name. Hidden through the same list as courses (lib/filters.ts).
export const CAMPUS_LABEL = "U of A dates";

export const CAMPUS_DATES: CampusDate[] = [
  // ---------- Winter 2027 (checked December 3, 2026) ----------
  { date: "2027-01-04", title: "Winter classes start", detail: "The first day of Winter Term classes." },
  {
    date: "2027-01-15",
    title: "Add/drop deadline",
    detail: "The last day to add a Winter class, or to drop one so it never shows on your record.",
  },
  {
    date: "2027-01-29",
    title: "Winter fees due",
    detail: "Winter Term fees are due. Paying after today adds late charges.",
  },
  {
    date: "2027-02-03",
    title: "Refund deadline",
    detail: "Withdraw from a Winter class after today and you pay its full fees.",
  },
  {
    date: "2027-02-15",
    end: "2027-02-19",
    title: "Reading week",
    detail: "No classes. Monday is Family Day, and Reading Week is Tuesday to Friday.",
  },
  {
    date: "2027-04-02",
    title: "Withdrawal deadline",
    detail: "The last day to withdraw from a Winter class. It shows on your record as a W.",
  },
  { date: "2027-04-09", title: "Last day of classes", detail: "The last day of Winter Term classes." },
  {
    date: "2027-04-12",
    end: "2027-04-24",
    title: "Final exams",
    detail: "Winter Term final exams. Your own exam dates are in your syllabi and on Bear Tracks.",
  },
];

const lastDay = (c: CampusDate) => c.end ?? c.date;

// The U of A dates that fall on one day
export function campusDatesOn(day: string, dates: CampusDate[] = CAMPUS_DATES): CampusDate[] {
  return dates.filter((c) => c.date <= day && day <= lastDay(c));
}

// How far ahead the phone's list mentions one
export const CAMPUS_SOON_DAYS = 14;

// What's happening now or coming up within two weeks, soonest first. For the phone's list, which has no grid.
export function campusDatesSoon(today: string, dates: CampusDate[] = CAMPUS_DATES): CampusDate[] {
  return dates
    .filter((c) => lastDay(c) >= today && daysUntil(c.date, today) <= CAMPUS_SOON_DAYS)
    .sort((a, b) => a.date.localeCompare(b.date));
}

// FullCalendar wants the day after the last one
export const campusEnd = (c: CampusDate) => (c.end ? addDays(c.end, 1) : undefined);
