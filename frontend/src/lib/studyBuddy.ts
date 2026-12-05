import { supabase } from "./supabase";
import { normalizeCourse } from "./courses";

// Study buddy (issue #67). No UI here; pages/StudyBuddy.tsx and components/StudyBuddyBadge.tsx call these.
// Tables, row-level security and functions come from supabase/migrations/20261119120000_study_buddy.sql.

export type StudyMatch = {
  id: number;
  course: string; // normalized, e.g. "CMPUT 174"
  user_a: string;
  user_b: string;
  user_a_name: string; // first name only, or "Classmate"
  user_b_name: string;
  ended_at: string | null;
  created_at: string;
};

// A match as the study buddy page lists it: the match plus its last message and whether it's unread
// (my_study_chats in 20261201140000_study_buddy_inbox.sql)
export type StudyChat = StudyMatch & {
  last_body: string | null; // cut to 140 characters; null if nobody has written yet
  last_from_me: boolean | null;
  last_at: string | null;
  unread: boolean;
};

export type StudyMessage = {
  id: number;
  match_id: number;
  sender: string;
  body: string;
  created_at: string;
};

export type StudyRequest = {
  course: string;
  created_at: string;
};

// Keep in sync with the 14 days in find_study_buddy
export const REQUEST_DAYS = 14;
// Keep in sync with max_active and max_new_per_day in find_study_buddy
// (newest copy: 20261203120000_rematch_after_unmatch.sql). The database enforces both; these are for the
// page's text.
export const MAX_BUDDIES_PER_COURSE = 5;
export const MAX_NEW_PER_DAY = 3;
export const MAX_MESSAGE = 2000;
// How much of a chat is loaded: the most recent messages
const MAX_LOADED_MESSAGES = 500;
export const MAX_REPORT = 1000;

const MESSAGE_COLUMNS = "id, match_id, sender, body, created_at";

// The other person's first name, from my side of the match
// A link to the Study buddy page that scrolls to one course and outlines it, so "Find a study buddy in
// CMPUT 174" lands on CMPUT 174. It doesn't start a search: that stays a button the person presses.
export function buddyLink(course: string): string {
  return `/study-buddy?course=${encodeURIComponent(normalizeCourse(course))}`;
}

export function partnerName(match: StudyMatch, me: string): string {
  return match.user_a === me ? match.user_b_name : match.user_a_name;
}

// Courses I'm waiting for a buddy in. Older requests have expired, so they aren't shown.
export async function loadRequests(): Promise<StudyRequest[]> {
  const cutoff = new Date(Date.now() - REQUEST_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("study_requests")
    .select("course, created_at")
    .gt("created_at", cutoff)
    .order("created_at");
  if (error) throw new Error(`Couldn't load your study buddy requests: ${error.message}`);
  return data;
}

// My active chats, most recent activity first, each with its last message and unread flag
export async function loadChats(): Promise<StudyChat[]> {
  const { data, error } = await supabase.rpc("my_study_chats");
  if (error) throw new Error(`Couldn't load your study buddies: ${error.message}`);
  return (data as StudyChat[] | null) ?? [];
}

// Match with whoever has waited longest in this course, or join the queue.
// Returns the match, or null if I'm now waiting. Fails with a readable message at either limit.
export async function findBuddy(course: string): Promise<StudyMatch | null> {
  const { data, error } = await supabase.rpc("find_study_buddy", { p_course: course });
  if (error) throw new Error(error.message);
  // A function that returns null comes back as a row of nulls
  const match = data as StudyMatch | null;
  return match?.id ? match : null;
}

// Stop waiting in a course
export async function cancelRequest(course: string): Promise<void> {
  const { error } = await supabase.from("study_requests").delete().eq("course", course);
  if (error) throw new Error(`Couldn't stop searching: ${error.message}`);
}

// Ends the chat for both of us. We aren't paired again in that course for a day
// (find_study_buddy in 20261203120000_rematch_after_unmatch.sql); block is the "never again".
export async function unmatch(matchId: number): Promise<void> {
  const { error } = await supabase.rpc("end_study_match", { p_match_id: matchId });
  if (error) throw new Error(`Couldn't unmatch: ${error.message}`);
}

// Ends every chat with this person and stops them being matched with me again, in any course
export async function block(matchId: number): Promise<void> {
  const { error } = await supabase.rpc("block_study_buddy", { p_match_id: matchId });
  if (error) throw new Error(`Couldn't block: ${error.message}`);
}

// Sends the note and a copy of the chat to the Cohort team, then blocks them
export async function report(matchId: number, reason: string): Promise<void> {
  const text = reason.trim();
  if (!text) throw new Error("Say what happened first.");
  const { error } = await supabase.rpc("report_study_buddy", {
    p_match_id: matchId,
    p_reason: text.slice(0, MAX_REPORT),
  });
  if (error) throw new Error(`Couldn't send the report: ${error.message}`);
}

// Someone I've blocked, for "Blocked people" on the Manage account page (20261201130000_unblock_study_buddy.sql).
// First name and course come from our latest chat.
export type BlockedPerson = {
  user_id: string;
  name: string;
  course: string | null;
  blocked_at: string;
  reported: boolean;
};

// The people I've blocked, newest first. Only ever my own blocks; nobody can see who blocked them.
export async function loadBlocked(): Promise<BlockedPerson[]> {
  const { data, error } = await supabase.rpc("my_study_blocks");
  if (error) throw new Error(`Couldn't load the people you've blocked: ${error.message}`);
  return (data as BlockedPerson[] | null) ?? [];
}

// Lifts my block. We can be paired again in any course we share (a new chat; the old one stays closed).
export async function unblock(userId: string): Promise<void> {
  const { error } = await supabase.rpc("unblock_study_buddy", { p_user: userId });
  if (error) throw new Error(`Couldn't unblock: ${error.message}`);
}

// Classes both of us have deadlines in this term, sorted, for their profile popup
// (mutual_courses in 20261205130000_mutual_courses.sql). null when the chat has ended.
export async function loadMutualCourses(matchId: number): Promise<string[] | null> {
  const { data, error } = await supabase.rpc("mutual_courses", { p_match_id: matchId });
  if (error) throw new Error(`Couldn't load your shared classes: ${error.message}`);
  return data as string[] | null;
}

// I've seen this chat, so it stops counting toward the nav badge
export async function markRead(matchId: number): Promise<void> {
  const { error } = await supabase.rpc("mark_study_match_read", { p_match_id: matchId });
  if (error) throw new Error(error.message);
}

// Active chats with a new match or a message I haven't seen
export async function unreadCount(): Promise<number> {
  const { data, error } = await supabase.rpc("study_buddy_unread_count");
  if (error) throw new Error(error.message);
  return (data as number | null) ?? 0;
}

export async function loadMessages(matchId: number): Promise<StudyMessage[]> {
  const { data, error } = await supabase
    .from("study_messages")
    .select(MESSAGE_COLUMNS)
    .eq("match_id", matchId)
    // Newest first with a limit, then turned around: Supabase returns at most 1,000 rows, and oldest-first
    // would cut off the messages just sent in a very long chat
    .order("created_at", { ascending: false })
    .limit(MAX_LOADED_MESSAGES);
  if (error) throw new Error(`Couldn't load messages: ${error.message}`);
  return data.reverse();
}

// The sender is filled in by the database from the login, so it can't be faked
export async function sendMessage(matchId: number, body: string): Promise<StudyMessage> {
  const text = body.trim();
  if (!text) throw new Error("Type a message first.");
  const { data, error } = await supabase
    .from("study_messages")
    .insert({ match_id: matchId, body: text.slice(0, MAX_MESSAGE) })
    .select(MESSAGE_COLUMNS)
    .single();
  if (error) throw new Error(`Couldn't send: ${error.message}`);
  return data;
}
