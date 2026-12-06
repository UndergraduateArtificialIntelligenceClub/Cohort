import type { Category, Deadline } from "../types";
import { courseLabel, normalizeCourse } from "./courses";
import { addDays, daysUntil, weekStart } from "./planner";

// The rules behind the search box (components/SearchPalette.tsx): which deadlines and pages match what was typed,
// and reading a typed line like "cmput 174 quiz 4 fri 2pm" as a new deadline. No UI and no Supabase here.

// ---------- Matching ----------
// Every word typed has to turn up somewhere; where it turns up decides the order. The start of the title beats
// the start of any word (course, category, keywords), which beats anywhere inside a word, which beats the
// letters appearing in order in the title ("asgn" finds "Assignment").

const WORD_CHAR = /[\p{L}\p{N}]/u;

function startsAWord(text: string, word: string): boolean {
  for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
    if (i === 0 || !WORD_CHAR.test(text[i - 1])) return true;
  }
  return false;
}

function inOrder(text: string, word: string): boolean {
  let at = 0;
  for (const char of word) {
    at = text.indexOf(char, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

// How well the words match a label and the words behind it. 0 means no match.
export function matchScore(words: string[], label: string, rest: string): number {
  const title = label.toLowerCase();
  const all = `${title} ${rest.toLowerCase()}`;
  let total = 0;
  for (const word of words) {
    const s = title.startsWith(word)
      ? 4
      : startsAWord(all, word)
        ? 3
        : all.includes(word)
          ? 2
          : word.length >= 3 && inOrder(title, word)
            ? 1
            : 0;
    if (s === 0) return 0;
    total += s;
  }
  return total;
}

// What a deadline can be found by besides its title: its course (with and without the space, so "cmput174" finds
// "CMPUT 174"), its category, and "exam" for midterms and finals
export function deadlineWords(d: Deadline): string {
  const course = courseLabel(d);
  const exam = d.category === "midterm" || d.category === "final" ? "exam" : "";
  return `${course} ${course.replace(/\s+/g, "")} ${d.category} ${exam}`;
}

// ---------- Quick add ----------
// "cmput 174 quiz 4 fri 2pm" -> CMPUT 174, "Quiz 4", this Friday, 2:00 PM, a quiz. Whatever isn't a date, a time,
// a weight or the course is the title. It only fills in the Add popup: nothing is saved until the student checks
// it there and presses Add, so a misread costs a correction, never a wrong date on the calendar.

export type QuickAdd = {
  deadline: Deadline;
  // Whether a date or time was typed. Without one the date is today, and searching matters more than adding.
  dated: boolean;
};

// A Map, not a plain object: typed words like "constructor" would otherwise be found on every object
function lookup<T>(entries: Record<string, T>): Map<string, T> {
  return new Map(Object.entries(entries));
}

const WEEKDAYS = lookup<number>({
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
});

const MONTHS = lookup<number>({
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
});

// Words that name what kind of deadline it is. They stay in the title ("Quiz 4") and also set the category.
const CATEGORY_WORDS = lookup<Category>({
  quiz: "quiz", quizzes: "quiz",
  lab: "lab", labs: "lab",
  midterm: "midterm", midterms: "midterm", exam: "midterm",
  final: "final", finals: "final",
  assignment: "assignment", assignments: "assignment", asgn: "assignment", assn: "assignment", hw: "assignment",
  homework: "assignment", essay: "assignment", paper: "assignment", project: "assignment", report: "assignment",
  presentation: "assignment",
});

// A "final" followed by one of these is coursework, not an exam you sit ("Final project"; see isSatExam)
const FINAL_COURSEWORK = new Set(["project", "paper", "essay", "report", "presentation"]);

// Short words that look like a course's letters next to a number ("lab 101", "room 204"), so they're never read as one
const NOT_COURSE = new Set([
  ...CATEGORY_WORDS.keys(), "a", "an", "and", "at", "by", "ch", "chapter", "for", "in", "module", "no", "on",
  "page", "part", "pg", "q", "question", "room", "sec", "section", "the", "to", "unit", "week", "wk",
]);

// Little words around a date or time that aren't part of the title ("due fri", "on dec 12", "at 2pm")
const CONNECTORS = new Set(["due", "on", "at", "by", "@", "-", "–", "for"]);

type Token = { text: string; word: string; used: boolean };

// "YYYY-MM-DD" for a month and day, in whichever year puts it closest to today (ties go to the future), so in
// December "jan 15" is next month and "dec 1" is last week, not next December
function nearestDate(month: number, day: number, today: string): string | null {
  const year = Number(today.slice(0, 4));
  let best: string | null = null;
  for (const y of [year - 1, year, year + 1]) {
    const date = new Date(Date.UTC(y, month - 1, day));
    // Feb 30 rolls into March: not a real date
    if (date.getUTCMonth() !== month - 1) return null;
    const iso = date.toISOString().slice(0, 10);
    if (best === null) best = iso;
    else {
      const gap = Math.abs(daysUntil(iso, today));
      const bestGap = Math.abs(daysUntil(best, today));
      if (gap < bestGap || (gap === bestGap && iso > best)) best = iso;
    }
  }
  return best;
}

// The next one of this weekday after today. "next fri" skips the one in this week (weeks start on Sunday, like
// the calendar), so on a Monday it's the Friday after this one, and on a Saturday it's six days away.
function weekdayDate(weekday: number, today: string, next: boolean): string {
  const ahead = (weekday - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7 || 7;
  const date = addDays(today, ahead);
  return next && weekStart(date) === weekStart(today) ? addDays(date, 7) : date;
}

function dayOfMonth(word: string): number | null {
  const match = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(word);
  return match ? Number(match[1]) : null;
}

// Mark tokens from..to (inclusive) used, plus a connector right before them
function take(tokens: Token[], from: number, to: number) {
  for (let i = from; i <= to; i++) tokens[i].used = true;
  if (from > 0 && CONNECTORS.has(tokens[from - 1].word)) tokens[from - 1].used = true;
}

function findDate(tokens: Token[], today: string): string | null {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].used) continue;
    const word = tokens[i].word;
    const nextWord = tokens[i + 1]?.word ?? "";
    if (word === "today" || word === "tonight") {
      take(tokens, i, i);
      return today;
    }
    if (word === "tomorrow" || word === "tmr" || word === "tmrw" || word === "tomorow") {
      take(tokens, i, i);
      return addDays(today, 1);
    }
    // "in 3 days", "in 2 weeks"
    if (word === "in" && /^\d{1,3}$/.test(nextWord)) {
      const unit = tokens[i + 2]?.word ?? "";
      const n = Number(nextWord);
      if (/^days?$/.test(unit)) {
        take(tokens, i, i + 2);
        return addDays(today, n);
      }
      if (/^weeks?$/.test(unit)) {
        take(tokens, i, i + 2);
        return addDays(today, n * 7);
      }
    }
    // "fri", "next friday", "this thurs"
    if ((word === "next" || word === "this") && WEEKDAYS.has(nextWord)) {
      take(tokens, i, i + 1);
      return weekdayDate(WEEKDAYS.get(nextWord)!, today, word === "next");
    }
    if (WEEKDAYS.has(word)) {
      take(tokens, i, i);
      return weekdayDate(WEEKDAYS.get(word)!, today, false);
    }
    // "dec 12", "december 12th"
    if (MONTHS.has(word) && dayOfMonth(nextWord) !== null) {
      const date = nearestDate(MONTHS.get(word)!, dayOfMonth(nextWord)!, today);
      if (date) {
        take(tokens, i, i + 1);
        return date;
      }
    }
    // "12 dec", "12th of december"
    if (dayOfMonth(word) !== null) {
      const of = nextWord === "of" ? 1 : 0;
      const month = tokens[i + 1 + of]?.word ?? "";
      if (MONTHS.has(month)) {
        const date = nearestDate(MONTHS.get(month)!, dayOfMonth(word)!, today);
        if (date) {
          take(tokens, i, i + 1 + of);
          return date;
        }
      }
    }
    // "2026-12-12"
    if (/^\d{4}-\d{2}-\d{2}$/.test(word)) {
      const date = new Date(`${word}T00:00:00Z`);
      if (!Number.isNaN(date.getTime()) && date.toISOString().startsWith(word)) {
        take(tokens, i, i);
        return word;
      }
    }
  }
  return null;
}

function clock(hour: number, minute: number): string | null {
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

// "2pm", "2:30 pm", "11:59p", "14:00", "noon", "midnight" (11:59 PM: "due at midnight" means the end of that day).
// A bare number is never a time: "quiz 2" is a quiz.
function findTime(tokens: Token[]): string | null {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].used) continue;
    const word = tokens[i].word;
    if (word === "noon") {
      take(tokens, i, i);
      return "12:00";
    }
    if (word === "midnight") {
      take(tokens, i, i);
      return "23:59";
    }
    const nextWord = tokens[i + 1]?.word ?? "";
    const joined = /^(am|pm|a\.m\.|p\.m\.)$/.test(nextWord) ? `${word}${nextWord.replace(/\./g, "")}` : word;
    const match = /^(\d{1,2})(?::(\d{2}))?(am|pm|a|p)?$/.exec(joined);
    if (!match || (!match[2] && !match[3])) continue;
    let hour = Number(match[1]);
    const minute = Number(match[2] ?? 0);
    if (match[3]) {
      if (hour < 1 || hour > 12) continue;
      hour = (hour % 12) + (match[3].startsWith("p") ? 12 : 0);
    } else if (hour >= 1 && hour <= 7) {
      // "2:30" with no am or pm: nothing at school is due at 2:30 in the morning
      hour += 12;
    }
    const time = clock(hour, minute);
    if (!time) continue;
    take(tokens, i, joined === word ? i : i + 1);
    return time;
  }
  return null;
}

// "15%" -> 15
function findWeight(tokens: Token[]): number | null {
  for (let i = 0; i < tokens.length; i++) {
    const match = /^(\d{1,3}(?:\.\d+)?)%$/.exec(tokens[i].word);
    if (tokens[i].used || !match || Number(match[1]) > 100) continue;
    take(tokens, i, i);
    return Number(match[1]);
  }
  return null;
}

// A course code: "cmput 174", "CMPUT174", "math 100", "chem 101l". A course already on the calendar is found first,
// so "phys 124" isn't missed for looking like something else.
function findCourse(tokens: Token[], knownCourses: string[]): string | null {
  const known = new Set(knownCourses);
  let guess: { course: string; from: number; to: number } | null = null;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].used) continue;
    const word = tokens[i].word;
    const whole = /^([a-z]{2,6})(\d{3}[a-z]?)$/.exec(word);
    const letters = whole ? whole[1] : /^[a-z]{2,6}$/.test(word) ? word : null;
    const number = whole ? whole[2] : tokens[i + 1] && !tokens[i + 1].used ? tokens[i + 1].word : "";
    if (!letters || !/^\d{3}[a-z]?$/.test(number)) continue;
    const course = normalizeCourse(`${letters} ${number}`);
    const to = whole ? i : i + 1;
    if (known.has(course)) {
      take(tokens, i, to);
      return course;
    }
    if (!guess && !NOT_COURSE.has(letters)) guess = { course, from: i, to };
  }
  if (!guess) return null;
  take(tokens, guess.from, guess.to);
  return guess.course;
}

function findCategory(tokens: Token[]): Category | null {
  for (let i = 0; i < tokens.length; i++) {
    const category = CATEGORY_WORDS.get(tokens[i].word);
    if (tokens[i].used || !category) continue;
    if (category === "final" && FINAL_COURSEWORK.has(tokens[i + 1]?.word ?? "")) return "assignment";
    return category;
  }
  return null;
}

// null when there's nothing to add (only a date, or nothing typed)
export function parseQuickAdd(query: string, today: string, knownCourses: string[] = []): QuickAdd | null {
  const tokens: Token[] = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((text) => ({ text, word: text.toLowerCase().replace(/[,;!?]+$/, ""), used: false }));
  if (tokens.length === 0) return null;

  const weight = findWeight(tokens);
  const time = findTime(tokens);
  const date = findDate(tokens, today);
  const course = findCourse(tokens, knownCourses);
  const category = findCategory(tokens);

  // The rest is the title, without connectors left hanging at either end ("Quiz 4 due" -> "Quiz 4")
  const rest = tokens.filter((t) => !t.used).map((t) => t.text);
  while (rest.length && CONNECTORS.has(rest[0].toLowerCase())) rest.shift();
  while (rest.length && CONNECTORS.has(rest[rest.length - 1].toLowerCase())) rest.pop();
  let title = rest.join(" ");

  // School when there's a course or a school word in it; anything else ("dentist 3pm") is personal
  const school = course !== null || category !== null;
  if (!title && school && category) title = category === "final" ? "Final exam" : category;
  if (!title) return null;
  title = title[0].toUpperCase() + title.slice(1);

  return {
    deadline: school
      ? { course: course ?? "", title, date: date ?? today, time, category: category ?? "assignment", source_text: null, weight }
      : { course: null, title, date: date ?? today, time, category: "personal", source_text: null, weight: null },
    dated: date !== null || time !== null,
  };
}
