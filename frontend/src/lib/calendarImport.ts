// Import from Google Calendar (or any calendar app) by uploading its export: a .zip of .ics files from Google,
// or one .ics from Apple Calendar or Outlook. The backend reads the file and sends back the upcoming one-time
// events (POST /import-calendar in backend/main.py); nothing is saved until the student picks which to keep.
// They come in as personal items: a calendar event has no course we could trust, and a personal item stays
// out of study buddy, the course library and everything else keyed on course (see isPersonal in courses.ts).
import type { Deadline } from "../types";
import { API } from "./config";
import { loadDeadlines } from "./deadlines";
import { authHeaders } from "./supabase";

export type CalendarEvent = {
  title: string;
  date: string;
  time: string | null;
};

export type CalendarImport = {
  events: CalendarEvent[]; // the soonest PICKER_LIMIT, without the ones already on the student's calendar
  already: number; // how many were left out because they're already on the calendar
  next: number; // how many more new ones the file has: importing it again brings them in
  tooMany: number; // how many the backend didn't send at all (past MAX_CALENDAR_EVENTS in backend/main.py)
};

// Nobody ticks through more than this in the picker. It's applied after leaving out what's already saved, so
// a file with more can be brought in a batch at a time by importing it again (the backend used to cut the
// file to 300, so a second import got the same 300 back and found nothing new).
export const PICKER_LIMIT = 300;

// Anything else is refused before it's sent, so the student isn't left waiting to hear it's the wrong file
export function isCalendarFile(file: File): boolean {
  return /\.(ics|zip)$/i.test(file.name);
}

export async function readCalendarFile(file: File): Promise<CalendarImport> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API}/import-calendar`, {
    method: "POST",
    headers: await authHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const data: { events: CalendarEvent[]; left_out?: number } = await res.json();

  // The database only stops a school date being saved twice: a personal item has no course, and no two
  // empty courses count as the same. So importing the same file again would double everything. Skip what's
  // already there instead, by title and day.
  const mine = new Set((await loadDeadlines()).filter((d) => d.course === null).map((d) => `${d.date} ${d.title}`));
  const fresh = data.events.filter((e) => !mine.has(`${e.date} ${e.title}`));
  return {
    events: fresh.slice(0, PICKER_LIMIT),
    already: data.events.length - fresh.length,
    next: Math.max(0, fresh.length - PICKER_LIMIT),
    tooMany: data.left_out ?? 0,
  };
}

export function toPersonal(e: CalendarEvent): Deadline {
  return {
    course: null,
    title: e.title,
    date: e.date,
    time: e.time,
    category: "personal",
    source_text: null,
    weight: null,
  };
}

// FastAPI sends errors as { "detail": "..." }
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {
    // the body wasn't JSON, so fall through to the generic message
  }
  return `Server error (${res.status})`;
}
