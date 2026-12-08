import { inEdmonton } from "./planner";
import { supabase, supabaseConfigured } from "./supabase";
import { refreshQuestsReady } from "./coins";

// Study sessions planned in a chat ("Thu 7 PM at Cameron Library, Going / Can't"), and the ones I'm going to, for
// the calendar. No UI here; components/SessionCard.tsx, PlanSession.tsx and pages/Calendar.tsx call these.
// The rules are in supabase/migrations/20261216120000_chat_cards.sql: a session is seen by whoever can read its
// card in the chat, and only the functions there can change one.

export type StudySession = {
  id: number;
  conversation_id: number;
  created_by: string | null;
  starts_at: string;
  place: string | null;
  topic: string | null;
  cancelled_at: string | null;
};

export type Rsvp = { session_id: number; user_id: string; going: boolean };

export const MAX_PLACE = 80;
export const MAX_TOPIC = 120;

// Plan one and post its card. starts: an Edmonton wall-clock day and time ("2026-12-10", "19:00").
export async function planSession(conversationId: number, day: string, time: string, place: string, topic: string): Promise<number> {
  const { data, error } = await supabase.rpc("plan_study_session", {
    p_conversation: conversationId,
    p_starts_at: edmontonToIso(day, time),
    p_place: place,
    p_topic: topic,
  });
  if (error) throw new Error(error.message);
  // "Plan a study session" may be this week's quest
  refreshQuestsReady();
  return data as number;
}

export async function rsvp(sessionId: number, going: boolean): Promise<void> {
  const { error } = await supabase.rpc("rsvp_study_session", { p_session: sessionId, p_going: going });
  if (error) throw new Error(error.message);
  // So may "Join a classmate's session"
  refreshQuestsReady();
}

export async function cancelSession(sessionId: number): Promise<void> {
  const { error } = await supabase.rpc("cancel_study_session", { p_session: sessionId });
  if (error) throw new Error(error.message);
}

export async function loadSessions(ids: number[]): Promise<{ sessions: StudySession[]; rsvps: Rsvp[] }> {
  if (ids.length === 0) return { sessions: [], rsvps: [] };
  const [sessions, rsvps] = await Promise.all([
    supabase.from("study_sessions").select("id, conversation_id, created_by, starts_at, place, topic, cancelled_at").in("id", ids),
    supabase.from("study_session_rsvps").select("session_id, user_id, going").in("session_id", ids),
  ]);
  if (sessions.error) throw new Error(`Couldn't load sessions: ${sessions.error.message}`);
  if (rsvps.error) throw new Error(`Couldn't load who's going: ${rsvps.error.message}`);
  return { sessions: sessions.data as StudySession[], rsvps: rsvps.data as Rsvp[] };
}

export type MySession = {
  id: number;
  conversation_id: number;
  course: string | null;
  label: string;
  starts_at: string;
  place: string | null;
  topic: string | null;
  going: number;
  planned_by_me: boolean;
};

// Sessions I'm going to, from `from` (an Edmonton day) on
export async function loadMySessions(from: string): Promise<MySession[]> {
  if (!supabaseConfigured) return [];
  const { data, error } = await supabase.rpc("my_study_sessions", { p_from: from });
  // Before the migration has run, the calendar just has no sessions
  if (error) return [];
  return data as MySession[];
}

// The UTC moment for an Edmonton day and time. Edmonton is UTC-6 all year from 2026, but that's never
// hardcoded (CLAUDE.md): try the offset Intl reports for that day.
export function edmontonToIso(day: string, time: string): string {
  const [h, m] = time.split(":").map(Number);
  const guess = new Date(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
  const shown = inEdmonton(guess);
  const diffMinutes =
    (Date.parse(`${shown.date}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 60000 + (shown.hour - h) * 60 + (shown.minute - m);
  return new Date(guess.getTime() - diffMinutes * 60000).toISOString();
}

// "Thu, Dec 10 · 7:00 PM", in Edmonton time
export function sessionWhen(startsAt: string): { day: string; time: string; date: string } {
  const at = new Date(startsAt);
  const { date } = inEdmonton(at);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", weekday: "short", month: "short", day: "numeric" }).format(at);
  const time = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", hour: "numeric", minute: "2-digit" })
    .format(at)
    .replace("a.m.", "AM")
    .replace("p.m.", "PM");
  return { day, time, date };
}
