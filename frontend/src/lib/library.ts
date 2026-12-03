import { supabase } from "./supabase";
import { normalizeCourse } from "./courses";
import { CATEGORIES, type Category, type Deadline } from "../types";

// Shared course library (issue #66). No UI here; SharedLibrary.tsx and the Upload page call these.
// Tables and row-level security come from supabase/migrations/20261118120000_shared_syllabi.sql.

export type SharedSyllabus = {
  id: string;
  course: string; // normalized, e.g. "CMPUT 174"
  instructor: string | null;
  deadlines: Deadline[];
  uploaded_by: string;
  use_count: number;
  updated_at: string;
};

// A "report a mistake" note. Supabase only returns the ones you filed or that are about your own uploads.
export type MistakeReport = {
  id: string;
  syllabus_id: string;
  reported_by: string;
  message: string;
  created_at: string;
};

const MAX_RESULTS = 8;

// Today as YYYY-MM-DD in the user's own timezone (toISOString would use UTC and flip a day early in the evening)
export function todayISO(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

// Anyone can write any JSON into a shared row, so only keep entries that look like real deadlines
function cleanDeadlines(raw: unknown, course: string): Deadline[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((d) => {
    if (typeof d !== "object" || d === null) return [];
    const { title, date, time, category, source_text, weight } = d as Record<string, unknown>;
    if (typeof title !== "string" || !title.trim()) return [];
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    if (!CATEGORIES.includes(category as Category)) return [];
    return [
      {
        course,
        title,
        date,
        // Entries shared before due times existed have none; a bad one is dropped rather than the whole deadline
        time: typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null,
        category: category as Category,
        source_text: typeof source_text === "string" ? source_text : "",
        weight: typeof weight === "number" && Number.isFinite(weight) ? weight : null,
      },
    ];
  });
}

// Search by course code ("cmput174" finds "CMPUT 174") or instructor name, most used first.
// An empty search lists the most used courses.
// Only syllabi with a deadline today or later, so last term's courses drop out once their final deadline passes.
export async function searchLibrary(query: string): Promise<SharedSyllabus[]> {
  const today = todayISO();
  let request = supabase
    .from("shared_syllabi")
    .select("id, course, instructor, deadlines, uploaded_by, use_count, updated_at")
    // last_deadline is kept up to date by a trigger (supabase/migrations/20261118130000_shared_syllabi_last_deadline.sql)
    .gte("last_deadline", today)
    .order("use_count", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(MAX_RESULTS);

  // Values are quoted in the filter below; drop characters that could break out of the quotes or act as wildcards
  const q = query.trim().replace(/[%_\\,()"*]/g, "");
  if (q) {
    const key = q.replace(/\s+/g, "").toUpperCase();
    request = request.or(`search_key.ilike."*${key}*",instructor.ilike."*${q}*"`);
  }

  const { data, error } = await request;
  if (error) throw new Error(`Couldn't search the course library: ${error.message}`);
  // Only upcoming deadlines, so "Use" doesn't bring in ones that already passed.
  // YYYY-MM-DD strings compare correctly as text.
  return data
    .map((row) => ({
      ...row,
      deadlines: cleanDeadlines(row.deadlines, row.course).filter((d) => d.date >= today),
    }))
    .filter((s) => s.deadlines.length > 0);
}

// Every course in the library this term, e.g. ["CMPUT 174", "STAT 151"], for the review popup's course name
// suggestions. Only the names: never who shared them.
export async function libraryCourses(): Promise<string[]> {
  const { data, error } = await supabase
    .from("shared_syllabi")
    .select("course")
    .gte("last_deadline", todayISO())
    .limit(1000);
  if (error) throw new Error(`Couldn't load the course list: ${error.message}`);
  return [...new Set(data.map((row) => row.course))].sort();
}

// Share deadlines the user just confirmed. The library keeps one entry per course and prof: if a classmate
// already shared this course with the same prof, the user counts as using theirs instead of adding a copy.
// Otherwise sharing the same course again replaces the user's earlier copy.
export async function shareDeadlines(deadlines: Deadline[], instructor: string | null): Promise<void> {
  const byCourse = new Map<string, Deadline[]>();
  for (const d of deadlines) {
    // Personal items have no course and never leave the user's own calendar
    if (d.course === null) continue;
    const course = normalizeCourse(d.course);
    if (!course) continue;
    // Only the syllabus facts; never the user's own id or done status
    const entry = {
      course,
      title: d.title,
      date: d.date,
      time: d.time ?? null,
      category: d.category,
      source_text: d.source_text,
      weight: d.weight ?? null,
    };
    byCourse.set(course, [...(byCourse.get(course) ?? []), entry]);
  }
  if (byCourse.size === 0) return;

  // share_syllabus does the matching on prof name and fills in uploaded_by from the login, so it can't be faked
  // (supabase/migrations/20261130120000_library_one_per_prof.sql)
  for (const [course, list] of byCourse) {
    const { error } = await supabase.rpc("share_syllabus", {
      p_course: course,
      p_instructor: instructor?.trim().slice(0, 100) || null,
      p_deadlines: list,
    });
    if (error) throw new Error(`Couldn't share ${course}: ${error.message}`);
  }
}

// Why something the student just saved won't show up in the course library, or null if it will. They're told on
// the calendar, because sharing that quietly does nothing looks like a bug. parsed is the dates from the syllabus.
export function whyNotInLibrary(parsed: Deadline[], fromCanvas: boolean): string | null {
  if (fromCanvas) return "Canvas imports aren't added to the course library.";
  if (parsed.length === 0) return "Not in the course library because the syllabus didn't give any dates.";
  // Same rule as searchLibrary: only syllabi with a deadline today or later are listed
  const today = todayISO();
  if (parsed.every((d) => d.date < today)) return "Not in the course library because its dates have passed.";
  return null;
}

// Count the current user as one more classmate using this shared syllabus
export async function markUsed(id: string): Promise<void> {
  const { error } = await supabase.rpc("use_shared_syllabus", { p_id: id });
  if (error) throw new Error(`Couldn't update the use count: ${error.message}`);
}

// Remove one of the user's own entries from the library
export async function stopSharing(id: string): Promise<void> {
  const { error } = await supabase.from("shared_syllabi").delete().eq("id", id);
  if (error) throw new Error(`Couldn't stop sharing: ${error.message}`);
}

// File (or replace) the user's mistake report on a shared syllabus
export async function reportMistake(syllabusId: string, message: string): Promise<void> {
  const text = message.trim();
  if (!text) throw new Error("Say what's wrong first.");
  const { error } = await supabase
    .from("shared_syllabus_reports")
    .upsert({ syllabus_id: syllabusId, message: text.slice(0, 1000) }, { onConflict: "syllabus_id,reported_by" });
  if (error) throw new Error(`Couldn't send the report: ${error.message}`);
}

// Reports on these entries that the user can see: their own, and any on entries they uploaded
export async function loadReports(syllabusIds: string[]): Promise<MistakeReport[]> {
  if (syllabusIds.length === 0) return [];
  const { data, error } = await supabase
    .from("shared_syllabus_reports")
    .select("id, syllabus_id, reported_by, message, created_at")
    .in("syllabus_id", syllabusIds)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Couldn't load reports: ${error.message}`);
  return data;
}

// Uploader marks a report as dealt with (or a reporter withdraws theirs)
export async function dismissReport(id: string): Promise<void> {
  const { error } = await supabase.from("shared_syllabus_reports").delete().eq("id", id);
  if (error) throw new Error(`Couldn't dismiss the report: ${error.message}`);
}
