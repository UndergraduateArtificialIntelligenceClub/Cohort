import { supabase, supabaseConfigured } from "./supabase";
import { normalizeCourse } from "./courses";
import { todayISO } from "./planner";
import { CATEGORIES, type Category, type Deadline, type UndatedItem } from "../types";

// Shared course library (issue #66). No UI here; SharedLibrary.tsx and the Upload page call these.
// Tables and row-level security come from supabase/migrations/20261118120000_shared_syllabi.sql.

export type SharedSyllabus = {
  id: string;
  course: string; // normalized, e.g. "CMPUT 174"
  instructor: string | null;
  deadlines: Deadline[];
  // Graded items the syllabus gave no date for, like a final exam scheduled later (bug 44). "Use" asks about them
  // the same way an upload does.
  undated: UndatedItem[];
  // Did I share this one? The library never says who shared an entry, not even as an id
  // (supabase/migrations/20261204110000_library_privacy.sql), so this is all the app knows.
  mine: boolean;
  use_count: number;
  updated_at: string;
};

// A "report a mistake" note. Supabase only returns the ones you filed or that are about your own uploads.
export type MistakeReport = {
  id: string;
  syllabus_id: string;
  mine: boolean; // I filed it. Whoever shared the entry sees the message, never who sent it.
  message: string;
  created_at: string;
};

const MAX_RESULTS = 8;

// PostgREST's "no such function": the library privacy migration hasn't been run yet
const NO_FUNCTION = "PGRST202";

async function myId(): Promise<string | undefined> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id;
}

// The ids of the entries I shared. Before the privacy migration is run the database has no function for it,
// and the column it replaces can still be read, so that's used instead.
export async function myEntries(): Promise<Set<string>> {
  const { data, error } = await supabase.rpc("my_library_entries");
  if (!error) return new Set((data as string[] | null) ?? []);
  if (error.code !== NO_FUNCTION) throw new Error(`Couldn't check which entries are yours: ${error.message}`);
  const me = await myId();
  if (!me) return new Set();
  const old = await supabase.from("shared_syllabi").select("id").eq("uploaded_by", me);
  return new Set((old.data ?? []).map((row) => row.id as string));
}

// Anyone can write any JSON into a shared row, so only keep entries that look like real deadlines
export function cleanDeadlines(raw: unknown, course: string): Deadline[] {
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

// The same check for the items with no date. Entries shared before the library kept them have none.
function cleanUndated(raw: unknown, course: string): UndatedItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((u) => {
    if (typeof u !== "object" || u === null) return [];
    const { title, category, source_text, weight } = u as Record<string, unknown>;
    if (typeof title !== "string" || !title.trim()) return [];
    if (!CATEGORIES.includes(category as Category)) return [];
    return [
      {
        course,
        title,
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
    .select("id, course, instructor, deadlines, undated, use_count, updated_at")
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

  const [{ data, error }, mine] = await Promise.all([request, myEntries()]);
  if (error) throw new Error(`Couldn't search the course library: ${error.message}`);
  // Every deadline, past ones too, the same as uploading the syllabus yourself: someone who joins mid-term
  // still gets the whole course on their calendar, and the review popup shows them all before saving.
  return data
    .map((row) => ({
      ...row,
      mine: mine.has(row.id),
      deadlines: cleanDeadlines(row.deadlines, row.course),
      undated: cleanUndated(row.undated, row.course),
    }))
    .filter((s) => s.deadlines.length > 0);
}

// How many of a shared syllabus's deadlines are today or later, for "12 deadlines · 8 left".
// YYYY-MM-DD strings compare correctly as text.
export function upcomingCount(deadlines: Deadline[], today = todayISO()): number {
  return deadlines.filter((d) => d.date >= today).length;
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
// undated is the items the syllabus gave no date for, shared without any date the student typed in for them:
// that date is their guess, not the syllabus's, so classmates are asked for it too.
export async function shareDeadlines(
  deadlines: Deadline[],
  undated: UndatedItem[],
  instructor: string | null,
): Promise<void> {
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

  const undatedByCourse = new Map<string, UndatedItem[]>();
  for (const u of undated) {
    const course = normalizeCourse(u.course);
    // Only courses being shared: an entry needs at least one dated deadline
    if (!byCourse.has(course)) continue;
    const item = { course, title: u.title, category: u.category, source_text: u.source_text, weight: u.weight ?? null };
    undatedByCourse.set(course, [...(undatedByCourse.get(course) ?? []), item]);
  }

  // share_syllabus does the matching on prof name and fills in uploaded_by from the login, so it can't be faked
  // (supabase/migrations/20261130120000_library_one_per_prof.sql)
  for (const [course, list] of byCourse) {
    const { error } = await supabase.rpc("share_syllabus", {
      p_course: course,
      p_instructor: instructor?.trim().slice(0, 100) || null,
      p_deadlines: list,
      p_undated: undatedByCourse.get(course) ?? [],
    });
    if (error) throw new Error(`Couldn't share ${course}: ${error.message}`);
  }
}

// Why something the student just saved won't show up in the course library, or null if it will. They're told on
// the calendar, because sharing that quietly does nothing looks like a bug. parsed is the dates from the syllabus.
export function whyNotInLibrary(parsed: Deadline[]): string | null {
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
  let { error } = await supabase.rpc("report_library_mistake", { p_syllabus: syllabusId, p_message: text.slice(0, 1000) });
  // Before the privacy migration is run: the way it was done until then
  if (error?.code === NO_FUNCTION) {
    ({ error } = await supabase
      .from("shared_syllabus_reports")
      .upsert({ syllabus_id: syllabusId, message: text.slice(0, 1000) }, { onConflict: "syllabus_id,reported_by" }));
  }
  if (error) throw new Error(`Couldn't send the report: ${error.message}`);
}

// Reports on these entries that the user can see: their own, and any on entries they shared
export async function loadReports(syllabusIds: string[]): Promise<MistakeReport[]> {
  if (syllabusIds.length === 0) return [];
  const { data, error } = await supabase.rpc("library_reports", { p_ids: syllabusIds });
  if (!error) return (data as MistakeReport[] | null) ?? [];
  if (error.code !== NO_FUNCTION) throw new Error(`Couldn't load reports: ${error.message}`);
  // Before the privacy migration is run
  const me = await myId();
  const old = await supabase
    .from("shared_syllabus_reports")
    .select("id, syllabus_id, reported_by, message, created_at")
    .in("syllabus_id", syllabusIds)
    .order("created_at", { ascending: false });
  if (old.error) throw new Error(`Couldn't load reports: ${old.error.message}`);
  return old.data.map(({ reported_by, ...report }) => ({ ...report, mine: reported_by === me }));
}

// ---------- The list the Upload page opens with ----------
// The library sits above the upload box, so it has to be there when the page first draws: the Upload page waits for
// it (with a skeleton) and draws everything at once, instead of showing the upload box and pushing it down a few
// seconds later when the library comes in. To keep that wait short it's fetched in the background once the app has
// opened (App.tsx) and kept for the next visit, so going back to Upload (or back and forth in the guided tour) draws
// it straight away.
export type LibraryPage = { results: SharedSyllabus[]; reports: MistakeReport[] };

const FRESH_MS = 60_000; // A list this new isn't fetched again when the page opens
let opening: { page: LibraryPage; at: number } | null = null;
let openingLoad: Promise<LibraryPage> | null = null;
// Bumped on each new login, so a list fetched for the last person is never kept for the next
let generation = 0;

if (supabaseConfigured) {
  let libraryUser: string | undefined;
  supabase.auth.onAuthStateChange((_event, session) => {
    const id = session?.user.id;
    if (id === libraryUser) return;
    libraryUser = id;
    generation++;
    opening = null;
    openingLoad = null;
  });
}

// The last list with nothing searched, or null if there isn't one yet
export function cachedLibrary(): LibraryPage | null {
  return opening?.page ?? null;
}

export function libraryIsFresh(): boolean {
  return !!opening && Date.now() - opening.at < FRESH_MS;
}

// The list with nothing searched, fetched again. Two callers at once (the background fetch and the page opening)
// share one fetch.
export function loadLibrary(): Promise<LibraryPage> {
  if (openingLoad) return openingLoad;
  const gen = generation;
  const load = (async () => {
    const results = await searchLibrary("");
    const reports = await loadReports(results.map((s) => s.id));
    const page = { results, reports };
    if (gen === generation) opening = { page, at: Date.now() };
    return page;
  })();
  openingLoad = load;
  const done = () => {
    if (openingLoad === load) openingLoad = null;
  };
  load.then(done, done);
  return load;
}

// The library box has the list again after something changed in it (a report, removing an entry)
export function rememberLibrary(page: LibraryPage) {
  opening = { page, at: Date.now() };
}

// Uploader marks a report as dealt with (or a reporter withdraws theirs)
export async function dismissReport(id: string): Promise<void> {
  const { error } = await supabase.from("shared_syllabus_reports").delete().eq("id", id);
  if (error) throw new Error(`Couldn't dismiss the report: ${error.message}`);
}
