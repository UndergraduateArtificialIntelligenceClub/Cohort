import type { Deadline } from "../types";
import { isPersonal, normalizeCourse } from "./courses";
import { daysUntil, toISO } from "./planner";
import { supabase } from "./supabase";

// "How cooked are you?": a one-tap poll after a quiz, midterm or final. No UI here; components/CookedCard.tsx
// draws it and pages/Calendar.tsx decides which exams get a card.
// The table, the "at least 5 answers" rule and who can see what are in
// supabase/migrations/20261203140000_cooked_poll.sql.

// Answers 1 to 5, in order. The database only stores the number.
export const COOKED_ANSWERS = ["Aced it", "Pretty good", "Medium", "Cooked", "Burnt to a crisp"] as const;

// How long after the exam its card stays on the calendar (the database takes answers for a week)
export const COOKED_DAYS = 3;
// Under this many answers nobody sees totals. The database decides; this is only for the card's wording.
export const COOKED_MIN = 5;

// What everyone said. "class": your course, same kind of exam, same day. "campus": too few classmates answered,
// so it's everyone at the U of A who wrote something that week. "none": not even 5 across campus yet.
export type CookedResults =
  | { scope: "class" | "campus"; total: number; counts: number[] }
  | { scope: "none"; total: number };

export type CookedVote = {
  deadline_id: string | null;
  course: string;
  category: string;
  exam_date: string;
  answer: number; // 1 to 5
  results: CookedResults;
};

const isExam = (d: Deadline) => d.category === "quiz" || d.category === "midterm" || d.category === "final";

// When an exam's card appears: 5 PM on its day, or 3 hours after it starts if that's later (a 6 PM final is
// asked about at 9 PM). Nobody wants "how did it go?" before they've written it.
// Keep in step with pending_cooked_asks in supabase/migrations/20261203150000_more_notifications.sql, which
// sends the notification at the same moment.
export function cookedOpensAt(d: Deadline): Date {
  const [y, m, day] = d.date.split("-").map(Number);
  const [h, min] = (d.time ?? "14:00").split(":").map(Number);
  const afterStart = new Date(y, m - 1, day, h + 3, min);
  const evening = new Date(y, m - 1, day, 17, 0);
  return afterStart > evening ? afterStart : evening;
}

// The vote that belongs to a deadline: by its id, or by course, kind and day (the id is gone from the vote if
// the deadline was deleted and added again)
export function voteFor(d: Deadline, votes: CookedVote[]): CookedVote | undefined {
  return (
    votes.find((v) => v.deadline_id !== null && v.deadline_id === d.id) ??
    votes.find(
      (v) => d.course !== null && v.course === normalizeCourse(d.course) && v.category === d.category && v.exam_date === d.date
    )
  );
}

// The quizzes and exams that get a card right now: over (see cookedOpensAt), at most COOKED_DAYS ago, and not
// skipped. Answered ones stay, so the results can be looked at again until the card is closed.
// Personal items have no course, so they never get one.
export function cookedExams(deadlines: Deadline[], skipped: Set<string>, now: Date = new Date()): Deadline[] {
  const today = toISO(now);
  return deadlines.filter((d) => {
    if (!d.id || isPersonal(d) || !isExam(d) || skipped.has(d.id)) return false;
    const ago = -daysUntil(d.date, today);
    return ago >= 0 && ago <= COOKED_DAYS && now >= cookedOpensAt(d);
  });
}

// "62%" for 21 of 34
export function share(count: number, total: number): number {
  return total === 0 ? 0 : Math.round((count / total) * 100);
}

// ---------- Supabase ----------

// My answers from the last week, each with what everyone said
export async function loadCookedVotes(): Promise<CookedVote[]> {
  const { data, error } = await supabase.rpc("my_cooked_votes");
  if (error) throw new Error(`Couldn't load the exam poll: ${error.message}`);
  return (data as CookedVote[] | null) ?? [];
}

// Answer for one exam (1 to 5). Also ticks it done. Returns what everyone said.
export async function castCookedVote(deadlineId: string, answer: number): Promise<CookedResults> {
  const { data, error } = await supabase.rpc("cast_cooked_vote", { p_deadline: deadlineId, p_answer: answer });
  if (error) throw new Error(error.message);
  return data as CookedResults;
}

// ---------- Skipped and closed cards, kept in this browser ----------
const SKIPPED_KEY = "cohort:cooked:skipped";

export function loadSkipped(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SKIPPED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

export function saveSkipped(ids: Set<string>) {
  try {
    localStorage.setItem(SKIPPED_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage blocked: the card just comes back next visit
  }
}
