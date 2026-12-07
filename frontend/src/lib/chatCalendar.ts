import { useEffect, useState } from "react";
import type { Deadline, DeadlineCategory } from "../types";
import type { DeadlineCard } from "./chatMessages";
import { normalizeCourse } from "./courses";
import { addDeadline, loadDeadlines } from "./deadlines";
import { addDays, todayISO } from "./planner";

// The calendar inside a chat (Cohort 2): "Up next" in the chat's course, sharing a deadline as a card, and adding a
// shared one to my own calendar. Only ever my own deadlines; nothing here reads anyone else's.

// A shared deadline added from a chat says so in source_text. That keeps it from counting as a date typed in on the
// calendar (classmate date changes only count typed-in finals, CLAUDE.md), and it isn't linked to anything.
export const FROM_CHAT = "Shared in a Cohort chat";

// My deadlines, loaded once and kept for a few minutes so every chat doesn't load them again
let cached: { at: number; deadlines: Deadline[] } | null = null;
const FRESH_MS = 3 * 60 * 1000;

export function forgetMyDeadlines() {
  cached = null;
}

export function useMyDeadlines(): Deadline[] | null {
  const [deadlines, setDeadlines] = useState<Deadline[] | null>(cached?.deadlines ?? null);
  useEffect(() => {
    if (cached && Date.now() - cached.at < FRESH_MS) return;
    let live = true;
    loadDeadlines()
      .then((loaded) => {
        cached = { at: Date.now(), deadlines: loaded };
        if (live) setDeadlines(loaded);
      })
      .catch(() => live && setDeadlines([]));
    return () => {
      live = false;
    };
  }, []);
  return deadlines;
}

// What's coming up in this course in the next 2 weeks, not done, soonest first. Nothing for a friend chat (no
// course), and never personal items.
export function upNextIn(deadlines: Deadline[], course: string | null, today = todayISO()): Deadline[] {
  if (course === null) return [];
  const wanted = normalizeCourse(course);
  const until = addDays(today, 14);
  return deadlines
    .filter((d) => d.course !== null && normalizeCourse(d.course) === wanted && !d.done && d.date >= today && d.date <= until)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "99").localeCompare(b.time ?? "99"))
    .slice(0, 6);
}

export function cardOf(d: Deadline): DeadlineCard {
  return {
    course: d.course,
    title: d.title,
    date: d.date,
    time: d.time ? d.time.slice(0, 5) : null,
    category: d.category,
    weight: d.weight ?? null,
  };
}

// Do I already have this one: same course, day and title (ignoring case and spaces)
export function haveCard(deadlines: Deadline[], card: DeadlineCard): boolean {
  const title = card.title.trim().toLowerCase().replace(/\s+/g, " ");
  return deadlines.some(
    (d) =>
      d.date === card.date &&
      (d.course === null ? card.course === null : card.course !== null && normalizeCourse(d.course) === normalizeCourse(card.course)) &&
      d.title.trim().toLowerCase().replace(/\s+/g, " ") === title,
  );
}

export async function addFromCard(card: DeadlineCard): Promise<Deadline> {
  const created = await addDeadline({
    course: card.course,
    title: card.title,
    date: card.date,
    time: card.time,
    category: card.category as DeadlineCategory,
    weight: card.weight,
    source_text: FROM_CHAT,
  });
  if (cached) cached.deadlines = [...cached.deadlines, created];
  return created;
}
