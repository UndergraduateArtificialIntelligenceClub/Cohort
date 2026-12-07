import { forget } from "./cache";
import { supabase } from "./supabase";
import { normalizeCourse } from "./courses";
import { cancelRequest } from "./studyBuddy";
import type { Deadline } from "../types";

// Postgres' "unique_violation": the user already has this course + title + date
const DUPLICATE = "23505";

// Save and load the logged in user's deadlines (issue #51). No UI here; pages call these.
// The deadlines table and its row-level security come from supabase/migrations (#30).

// Only the columns that make up a Deadline, so loaded rows match the type
const COLUMNS = "id, done, course, title, date, time, category, source_text, weight, done_at, created_at";

// Postgres sends a TIME back as "23:59:00"; the app uses "23:59" everywhere (types.ts)
function fromRow(row: Deadline): Deadline {
  return { ...row, time: row.time ? row.time.slice(0, 5) : null };
}

// The logged in user's id. Supabase rejects reads and writes from anyone else.
async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error("Please log in first.");
  return id;
}

// The database refuses a weight outside 0 to 100 (supabase/migrations/20261204120000_weight_range.sql), and one
// such row would stop a whole upload from saving. A parser answer or a library entry can still carry one (an older
// backend, or an entry shared before the check), so it's saved as unknown instead.
function percentOrNull(weight: number | null | undefined): number | null {
  return typeof weight === "number" && Number.isFinite(weight) && weight >= 0 && weight <= 100 ? weight : null;
}

// Add deadlines (e.g. the ones confirmed in the review popup) to the user's saved list.
// Deadlines the user already has (same course, title and date) are skipped, so uploading
// the same syllabus twice doesn't create duplicates (#64). The one thing a re-upload does change is a
// missing time: if the saved copy has none and the new one does, it's filled in. A time the user set stays.
// Course names are stored normalized ("Stat 151" -> "STAT 151"), so a syllabus you uploaded and
// the same course from the shared library count as the same course.
// Returns the ids of the ones that were new: how many for the "added" popup (components/SavedPopup.tsx), and
// which ones drop onto the calendar one by one (Calendar.tsx).
export async function saveDeadlines(deadlines: Deadline[]): Promise<string[]> {
  // The calendar's cached list (lib/cache.ts) doesn't have these, so its next visit waits for the real list.
  // Otherwise it would show the old one, and the upload's reveal of the new dates would play before they're there.
  forget("calendar:deadlines");
  if (deadlines.length === 0) return [];
  const user_id = await currentUserId();
  // Every row needs user_id, or the insert policy rejects it
  const rows = deadlines.map((d) => ({
    ...d,
    course: d.course === null ? null : normalizeCourse(d.course),
    time: d.time ?? null,
    weight: percentOrNull(d.weight),
    user_id,
  }));
  // Matches the unique constraint in supabase/migrations/20261118000000_unique_deadlines.sql
  // Asking for the rows back only returns the ones that were inserted, not the duplicates that were skipped
  const { data, error } = await supabase
    .from("deadlines")
    .upsert(rows, { onConflict: "user_id,course,title,date", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(`Couldn't save deadlines: ${error.message}`);

  // Only rows that were skipped and have no time yet match, so this never touches the ones just added
  const fills = rows.flatMap((row) =>
    row.time && row.course !== null
      ? [
          supabase
            .from("deadlines")
            .update({ time: row.time })
            .match({ user_id, course: row.course, title: row.title, date: row.date })
            .is("time", null),
        ]
      : []
  );
  for (const { error: fillError } of await Promise.all(fills)) {
    if (fillError) throw new Error(`Couldn't save deadline times: ${fillError.message}`);
  }
  return data.map((row) => row.id as string);
}

// Add one date the user typed in on the calendar, school or personal, and return it as saved.
// Unlike saveDeadlines, a school item they already have is an error, so they find out instead of nothing happening.
export async function addDeadline(deadline: Deadline): Promise<Deadline> {
  const user_id = await currentUserId();
  const { data, error } = await supabase
    .from("deadlines")
    .insert({
      course: deadline.course === null ? null : normalizeCourse(deadline.course),
      title: deadline.title,
      date: deadline.date,
      time: deadline.time ?? null,
      category: deadline.category,
      source_text: deadline.source_text,
      weight: deadline.weight ?? null,
      user_id,
    })
    .select(COLUMNS)
    .single();
  if (error?.code === DUPLICATE) throw new Error("That's already on your calendar for that day.");
  if (error) throw new Error(`Couldn't add it: ${error.message}`);
  return fromRow(data as Deadline);
}

// The user's saved deadlines, soonest first (same order as bySchedule in lib/planner.ts)
export async function loadDeadlines(): Promise<Deadline[]> {
  const user_id = await currentUserId();
  const { data, error } = await supabase
    .from("deadlines")
    .select(COLUMNS)
    .eq("user_id", user_id)
    .order("date")
    .order("time", { nullsFirst: false });
  if (error) throw new Error(`Couldn't load deadlines: ${error.message}`);
  return (data as Deadline[]).map(fromRow);
}

// The courses the user added from a syllabus, the course library or Canvas, normalized, e.g. {"CMPUT 174"}.
// The course library uses it to mark courses that are already on the calendar. Dates typed in on the calendar
// (no source_text) don't count: one typed-in final used to turn every library entry for the course, from
// every prof, into "Added". Using an entry still can't make duplicates: saveDeadlines skips the ones you already
// have. Personal items have no course.
export async function loadMyCourses(): Promise<Set<string>> {
  const user_id = await currentUserId();
  const { data, error } = await supabase
    .from("deadlines")
    .select("course")
    .eq("user_id", user_id)
    .not("course", "is", null)
    .not("source_text", "is", null);
  if (error) throw new Error(`Couldn't load your courses: ${error.message}`);
  // Rows saved before course names were normalized may still be "Stat 151"
  return new Set(data.flatMap((row) => (row.course ? [normalizeCourse(row.course)] : [])));
}

// Update the fields on an existing deadline
export async function updateDeadline(
  id: string,
  changes: Partial<Deadline>
): Promise<void> {
  // course is null when it's being turned into a personal item
  const row = changes.course == null ? changes : { ...changes, course: normalizeCourse(changes.course) };
  const { error } = await supabase
    .from("deadlines")
    .update(row)
    .eq("id", id);

  if (error?.code === DUPLICATE) throw new Error("That's already on your calendar for that day.");
  if (error) {
    throw new Error(`Couldn't update deadline: ${error.message}`);
  }
}

// Delete a deadline
export async function deleteDeadline(id: string): Promise<void> {
  const { error } = await supabase
    .from("deadlines")
    .delete()
    .eq("id", id);

  if (error) {
    throw new Error(`Couldn't delete deadline: ${error.message}`);
  }
}

// Delete every date in one course, so dropping a course doesn't mean deleting its dates one by one.
// Pass the course exactly as it's stored (deadline.course), so it removes the same rows the calendar groups
// under that course. Personal items have no course, so they can never be caught by this.
// Leaving a course also stops you waiting for a study buddy in it, since you can only look for one in your
// own courses (#67). Buddies you're already matched with stay, and so do syllabi shared to the course library.
export async function deleteCourse(course: string): Promise<void> {
  const user_id = await currentUserId();
  // First, so if it fails nothing is deleted and you can just try again.
  // Requests are stored normalized; older deadline rows might not be.
  await cancelRequest(normalizeCourse(course));
  const { error } = await supabase
    .from("deadlines")
    .delete()
    .eq("user_id", user_id)
    .eq("course", course);

  if (error) {
    throw new Error(`Couldn't delete ${course}: ${error.message}`);
  }
}

// How many classmates have ticked the same deadline done (classmates_done in 20261207100000_rewards.sql), for the
// line after ticking it. 0 under 5, and 0 if anything goes wrong: it's a nice extra, never worth an error.
export async function classmatesDone(id: string): Promise<number> {
  const { data, error } = await supabase.rpc("classmates_done", { p_deadline: id });
  return error || typeof data !== "number" ? 0 : data;
}

// "Tick all" on the late list: many at once, for catching up after joining partway through a term. Returns each
// one's done time as the database set it (null for ones added after they were due, which count as on time:
// 20261215100000_tick_late_on_time.sql).
export async function setManyDone(ids: string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.from("deadlines").update({ done: true }).in("id", ids).select("id, done_at");
  if (error) throw new Error(`Couldn't tick them off: ${error.message}`);
  return new Map((data as { id: string; done_at: string | null }[]).map((row) => [row.id, row.done_at]));
}

// Mark a deadline as done or not done
export async function setDone(
  id: string,
  done: boolean
): Promise<void> {
  const { error } = await supabase
    .from("deadlines")
    .update({ done })
    .eq("id", id);

  if (error) {
    throw new Error(`Couldn't update deadline status: ${error.message}`);
  }
}
