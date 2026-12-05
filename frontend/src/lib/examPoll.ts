import type { Deadline } from "../types";
import { normalizeCourse } from "./courses";
import { daysUntil, edmontonMoment, inEdmonton, isSatExam } from "./planner";
import { supabase } from "./supabase";

// The two one-tap questions around an exam: "How ready are you?" the day before, and "How cooked are you?"
// once it's over. After answering, you see how the rest of the class feels. No UI here;
// components/ExamPollCard.tsx draws it and pages/Calendar.tsx decides which exams get a card.
// The table, the "at least 5 answers" rule and who can see what are in
// supabase/migrations/20261203140000_cooked_poll.sql and 20261203160000_ready_poll.sql.

export type PollKind = "ready" | "cooked";

// Answers 1 to 5, best to worst, for each question. The database only stores the number.
// The ends of each scale are in capitals, so the extremes read as extreme
// Each answer's emoji, in the same order, rides on the slider's thumb (components/ExamPollCard.tsx).
export const POLLS: Record<PollKind, { question: string; answers: readonly string[]; emoji: readonly string[] }> = {
  ready: {
    question: "How ready are you?",
    answers: ["READY", "Mostly ready", "Getting there", "Not really", "NOT AT ALL"],
    emoji: ["😎", "🙂", "😅", "😬", "😵"],
  },
  cooked: {
    question: "How cooked are you?",
    answers: ["LOCKED IN", "Pretty good", "Idk", "Cooked", "IT'S GENUINELY WRAPS"],
    emoji: ["🔒", "🙂", "🤷", "🍳", "💀"],
  },
};

// How long after the exam its "cooked" card stays on the calendar (the database takes answers for a week)
export const COOKED_DAYS = 3;
// Under this many answers nobody sees totals. The database decides; this is only for the card's wording.
export const POLL_MIN = 5;
// A course with more quizzes than this has routine ones (weekly quizzes, pre-class quizzes), and nobody wants
// to be asked how cooked they are 30 times a term. Those courses' quizzes get no cards at all.
export const QUIZ_POLL_MAX = 5;
// Counting isn't enough: a course with 30 pre-class quizzes can have only the next three on the calendar
// (a Canvas import brings what's upcoming). So a quiz is also left alone when its name says it's routine or
// online: "Pre-class quiz 7.5 due", "Weekly quiz 4", "Practice quiz", "Reading quiz".
const ROUTINE_QUIZ = /\bpre[- ]?(class|lecture|lab|reading)|\b(weekly|daily|practice|reading|online|participation|homework|syllabus|survey|check[- ]?in)\b|\bdue$/i;
// Something due at the end of the day is handed in online, not sat in a room, so there's no "how did it go?"
const ONLINE_DUE_FROM = "22:00";
// "Not really" or worse on "How ready are you?" offers a study buddy
export const NOT_READY = 4;

// What everyone said. "class": your course, same kind of exam, same day. "campus": too few classmates answered,
// so it's everyone at the U of A who wrote something that week. "none": not even 5 across campus yet.
export type PollResults =
  | { scope: "class" | "campus"; total: number; counts: number[] }
  | { scope: "none"; total: number };

export type ExamVote = {
  kind: PollKind;
  deadline_id: string | null;
  course: string;
  category: string;
  exam_date: string;
  answer: number; // 1 to 5
  results: PollResults;
};

// One card on the calendar: an exam, which question, and the answer if there is one
export type ExamPoll = { exam: Deadline; kind: PollKind; vote: ExamVote | undefined };

// ---------- Which exams get asked about ----------

// A quiz you sit, as far as we can tell: not named like a routine or online one, and not due late at night
export function isSatQuiz(d: Deadline): boolean {
  return d.category === "quiz" && !ROUTINE_QUIZ.test(d.title.trim()) && !(d.time && d.time >= ONLINE_DUE_FROM);
}

// Midterms and finals always. Quizzes only when they look like one you sit (isSatQuiz) in a course with a few
// of them (see QUIZ_POLL_MAX). Personal items have no course, so never.
// Missing a real quiz costs nothing; asking about a routine one every week is what makes people close the tab.
function pollable(d: Deadline, quizzesIn: Map<string, number>): boolean {
  if (!d.id || d.course === null) return false;
  // Not a "Final project" or a take-home due at midnight (isSatExam in lib/planner.ts)
  if (d.category === "midterm" || d.category === "final") return isSatExam(d);
  return isSatQuiz(d) && (quizzesIn.get(normalizeCourse(d.course)) ?? 0) <= QUIZ_POLL_MAX;
}

// When an exam's "cooked" card appears: 5 PM on its day, or 3 hours after it starts if that's later (a 6 PM
// final is asked about at 9 PM), on Edmonton's clock wherever the phone is. Nobody wants "how did it go?" before
// they've written it. Keep in step with pending_cooked_asks (newest copy in
// supabase/migrations/20261204100000_review_fixes.sql), which sends the notification at the same moment.
export function cookedOpensAt(d: Deadline): Date {
  const [h, min] = (d.time ?? "14:00").split(":").map(Number);
  const afterStart = edmontonMoment(d.date, h + 3, min);
  const evening = edmontonMoment(d.date, 17, 0);
  return afterStart > evening ? afterStart : evening;
}

// "How ready are you?" is asked the whole day before, and on the day itself until the exam starts. With no
// start time, only the day before: on the day we can't tell whether it has been written yet.
function readyOpen(d: Deadline, now: Date): boolean {
  const days = daysUntil(d.date, inEdmonton(now).date);
  if (days === 1) return true;
  if (days !== 0 || !d.time) return false;
  const [h, min] = d.time.split(":").map(Number);
  return now < edmontonMoment(d.date, h, min);
}

// "How cooked are you?" is off for now (decided 2026-12-05): it's only asked about exams in a course the team
// listed in cooked_poll_courses, to try it on one course first. The list starts empty, so nobody is asked. The
// 5pm push follows the same list (pending_cooked_asks in supabase/migrations/20261210100000_cooked_poll_courses.sql).
function cookedOpen(d: Deadline, now: Date, cookedCourses: ReadonlySet<string>): boolean {
  if (d.course === null || !cookedCourses.has(normalizeCourse(d.course))) return false;
  const ago = -daysUntil(d.date, inEdmonton(now).date);
  return ago >= 0 && ago <= COOKED_DAYS && now >= cookedOpensAt(d);
}

// The vote that belongs to a deadline: by its id, or by course, kind of exam and day (the id is gone from the
// vote if the deadline was deleted and added again)
export function voteFor(d: Deadline, kind: PollKind, votes: ExamVote[]): ExamVote | undefined {
  const mine = votes.filter((v) => v.kind === kind);
  return (
    // Same day as well: an answer given before the exam was moved belongs to the old date's class, and the
    // moved exam should be asked about afresh
    mine.find((v) => v.deadline_id !== null && v.deadline_id === d.id && v.exam_date === d.date) ??
    mine.find(
      (v) => d.course !== null && v.course === normalizeCourse(d.course) && v.category === d.category && v.exam_date === d.date
    )
  );
}

// ---------- Closed cards, kept in this browser ----------
// A card that was closed stays closed, with one exception: if you answered and closed it while it still said
// "results show once 5 have answered", it comes back by itself when there are results to show.
//   "skipped"  closed without answering
//   "waiting"  answered, closed before any results
//   "seen"     closed with the results on screen
export type Closed = Record<string, "skipped" | "waiting" | "seen">;
const CLOSED_KEY = "cohort:exam-poll:closed";
// The date is part of it, so a card closed before the exam was moved doesn't stay closed for the new date
const closedKey = (poll: Pick<ExamPoll, "exam" | "kind">) => `${poll.kind}:${poll.exam.id}:${poll.exam.date}`;

export function loadClosed(): Closed {
  try {
    return JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "{}");
  } catch {
    return {};
  }
}

// The list with this card closed. Also saves it.
export function closePoll(closed: Closed, poll: ExamPoll): Closed {
  const how = !poll.vote ? "skipped" : poll.vote.results.scope === "none" ? "waiting" : "seen";
  const next = { ...closed, [closedKey(poll)]: how } as Closed;
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: the card just comes back next visit
  }
  return next;
}

// The cards to show right now, soonest exam first. cookedCourses: the courses that get "How cooked are you?"
// (loadCookedCourses), normalized.
export function examPolls(
  deadlines: Deadline[],
  votes: ExamVote[],
  closed: Closed,
  cookedCourses: ReadonlySet<string>,
  now: Date = new Date()
): ExamPoll[] {
  const quizzesIn = new Map<string, number>();
  for (const d of deadlines) {
    if (d.category !== "quiz" || d.course === null) continue;
    const course = normalizeCourse(d.course);
    quizzesIn.set(course, (quizzesIn.get(course) ?? 0) + 1);
  }

  const polls: ExamPoll[] = [];
  for (const exam of deadlines) {
    if (!pollable(exam, quizzesIn)) continue;
    // Ready is skipped once the exam is ticked done: they've written it
    const kind: PollKind | null = cookedOpen(exam, now, cookedCourses) ? "cooked" : !exam.done && readyOpen(exam, now) ? "ready" : null;
    if (!kind) continue;
    const vote = voteFor(exam, kind, votes);
    // The second key is how closed cards were remembered before the date was part of it
    const was = closed[closedKey({ exam, kind })] ?? closed[`${kind}:${exam.id}`];
    const resultsCameIn = was === "waiting" && vote !== undefined && vote.results.scope !== "none";
    if (was === undefined || resultsCameIn) polls.push({ exam, kind, vote });
  }
  return polls;
}

// "62" for 21 of 34
export function share(count: number, total: number): number {
  return total === 0 ? 0 : Math.round((count / total) * 100);
}

// ---------- Supabase ----------

// My answers for exams from a week ago onward, each with what everyone said
export async function loadExamVotes(): Promise<ExamVote[]> {
  const { data, error } = await supabase.rpc("my_exam_votes");
  if (error) throw new Error(`Couldn't load the exam poll: ${error.message}`);
  return (data as ExamVote[] | null) ?? [];
}

// The courses "How cooked are you?" is switched on for (see cookedOpen). Throws if they can't be loaded, e.g.
// before the migration is run; the calendar then treats it as none, which is the same as off.
export async function loadCookedCourses(): Promise<Set<string>> {
  const { data, error } = await supabase.from("cooked_poll_courses").select("course");
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((row: { course: string }) => row.course));
}

// Answer one question for one exam (1 to 5). "cooked" also ticks it done. Returns what everyone said.
export async function castExamVote(deadlineId: string, kind: PollKind, answer: number): Promise<PollResults> {
  const { data, error } = await supabase.rpc("cast_exam_vote", { p_deadline: deadlineId, p_kind: kind, p_answer: answer });
  if (error) throw new Error(error.message);
  return data as PollResults;
}
