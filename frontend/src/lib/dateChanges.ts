import { queueGoogleSync } from "./googleCalendar";
import { supabase } from "./supabase";
import type { Deadline } from "../types";

// Classmate date changes: when classmates who added a course from the same library entry move one of its
// dates, the ones who haven't are asked whether to move theirs. The same for a final exam date they added. No UI here; components/DateChangeCard.tsx
// draws the question and pages/Calendar.tsx shows it.
//
// Every rule (who takes part, which moves count, how many it takes) is in the database and only there:
// supabase/migrations/20261203190000_date_changes.sql. This file just calls it. Nothing ever moves by itself.

// One question for one of my deadlines: `movers` classmates moved it from from_date (where mine still is)
// to to_date. The database sends at most one per deadline.
export type DateSuggestion = {
  deadline_id: string;
  from_date: string; // "YYYY-MM-DD"
  to_date: string;
  movers: number;
};

// Called right after "Use" saves a library entry's deadlines, so those copies take part. A bonus: the
// deadlines are already saved, so callers carry on if this fails.
export async function linkLibraryDeadlines(libraryId: string): Promise<void> {
  const { error } = await supabase.rpc("link_library_deadlines", { p_library: libraryId });
  if (error) throw new Error(`Couldn't link the deadlines to the course library: ${error.message}`);
}

// What I'm being asked right now. Loading it also tells the database I've seen these, so if I then change the
// date by hand it knows I was following the suggestion.
export async function loadDateSuggestions(): Promise<DateSuggestion[]> {
  const { data, error } = await supabase.rpc("my_date_suggestions");
  if (error) throw new Error(`Couldn't load date changes: ${error.message}`);
  return (data as DateSuggestion[] | null) ?? [];
}

// "Move mine": the database moves the deadline, and only if the suggestion still stands
export async function followDateChange(deadlineId: string, date: string): Promise<void> {
  const { error } = await supabase.rpc("follow_date_change", { p_deadline: deadlineId, p_date: date });
  if (error) throw new Error(error.message);
  queueGoogleSync();
}

// "Keep mine": don't ask about this day again. It also counts against the change for everyone else.
export async function keepMyDate(deadlineId: string, date: string): Promise<void> {
  const { error } = await supabase.rpc("keep_my_date", { p_deadline: deadlineId, p_date: date });
  if (error) throw new Error(error.message);
}

// ---------- A final exam date that classmates added ----------
// Most syllabi say the final is "TBA". Once classmates who added the course from the same library entry have
// typed the date in, the ones with no final on their calendar are asked whether to add it.

// `adders` classmates typed in a final for `course` on to_date. At most one per library entry.
export type FinalSuggestion = {
  library_id: string;
  course: string; // normalized, e.g. "CMPUT 174"
  to_date: string; // "YYYY-MM-DD"
  adders: number;
};

export async function loadFinalSuggestions(): Promise<FinalSuggestion[]> {
  const { data, error } = await supabase.rpc("my_final_suggestions");
  if (error) throw new Error(`Couldn't load final exam dates: ${error.message}`);
  return (data as FinalSuggestion[] | null) ?? [];
}

// "Add it": the database adds "Final exam" on that day, only if the suggestion still stands, and returns it.
// It has no time: the card tells the person to get the start time from Bear Tracks.
export async function addSuggestedFinal(suggestion: FinalSuggestion): Promise<Deadline> {
  const { data, error } = await supabase.rpc("add_suggested_final", {
    p_library: suggestion.library_id,
    p_date: suggestion.to_date,
  });
  if (error) throw new Error(error.message);
  queueGoogleSync();
  return {
    id: data as string,
    done: false,
    course: suggestion.course,
    title: "Final exam",
    date: suggestion.to_date,
    time: null,
    category: "final",
    source_text: null,
    weight: null,
  };
}

// "No thanks": don't ask about this day again. It also counts against it for everyone else.
export async function skipSuggestedFinal(suggestion: FinalSuggestion): Promise<void> {
  const { error } = await supabase.rpc("skip_suggested_final", {
    p_library: suggestion.library_id,
    p_date: suggestion.to_date,
  });
  if (error) throw new Error(error.message);
}
