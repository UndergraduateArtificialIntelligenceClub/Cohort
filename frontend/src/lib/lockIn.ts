import { useEffect, useSyncExternalStore } from "react";
import { fromRow, type AvatarLook } from "./avatar";
import { listenLive } from "./live";
import { supabase, supabaseConfigured } from "./supabase";

// Lock in: a timer you start on something you're working on, which the people you chat with can see
// ("Maya · CMPUT 204 · 42 min"), with a week board and friend streaks. No UI here: pages/LockIn.tsx, the nav's
// badge and components/LockInBar.tsx draw it. Every rule is in supabase/migrations/20270116100000_lock_in.sql;
// this file shows what lock_in_state() returns, and keeps one copy of it for the whole tab.
//
// Who sees what (decided in the database, said again on the page): people you share an active pair chat with see
// your first name, the course code and how long. Classmates only ever see a count per course, from 2. A hidden
// session shows to nobody. Nothing here pays coins.

// Keep these the same as the migration's lock_in_max_minutes(), lock_in_min_minutes() and lock_in_streak_minutes()
export const MAX_MINUTES = 240;
export const MIN_COUNTED = 5;
export const STREAK_MINUTES = 10;
// The lengths offered, and what "+25 min" adds
export const LENGTHS = [25, 50, 90, 120];
export const EXTEND_MINUTES = 25;

export type Session = {
  id: number;
  course: string | null;
  deadline_id: string | null;
  started_at: string;
  ends_at: string;
  hidden: boolean;
};

export type LivePerson = {
  name: string;
  look: AvatarLook;
  course: string | null;
  started_at: string;
  ends_at: string;
  // Our chat, to open it
  conversationId: number | null;
  // Days in a row we both locked in
  streak: number;
};

export type BoardRow = { name: string; look: AvatarLook; minutes: number; me: boolean; streak: number; live: boolean };

export type LockInState = {
  // The server's clock minus this device's, so a phone whose clock is off still counts the right minutes
  offset: number;
  mine: Session | null;
  // My last finished session, and the minutes it counted for (0 under MIN_COUNTED)
  last: (Session & { minutes: number }) | null;
  live: LivePerson[];
  courses: { course: string; count: number }[];
  board: BoardRow[];
  // How many people I chat with: 0 means the board can only ever be me
  friends: number;
  my: { today: number; week: number; streak: number; sessions: number };
};

type PersonRow = { name: string; emoji: string | null; color: number | null; photo: string | null };
type Raw = {
  now: string;
  mine: Session | null;
  last: (Session & { minutes: number }) | null;
  live: (PersonRow & { course: string | null; started_at: string; ends_at: string; conversation_id: number | null; streak: number })[];
  courses: { course: string; count: number }[];
  board: (PersonRow & { minutes: number; me: boolean; streak: number; live: boolean })[];
  friends: number;
  my: LockInState["my"];
};

const look = (row: PersonRow) => fromRow({ avatar_emoji: row.emoji, avatar_color: row.color, avatar_photo: row.photo });

function fromRaw(raw: Raw): LockInState {
  return {
    offset: new Date(raw.now).getTime() - Date.now(),
    mine: raw.mine,
    last: raw.last,
    live: raw.live.map((p) => ({
      name: p.name,
      look: look(p),
      course: p.course,
      started_at: p.started_at,
      ends_at: p.ends_at,
      conversationId: p.conversation_id,
      streak: p.streak,
    })),
    courses: raw.courses,
    board: raw.board.map((r) => ({ name: r.name, look: look(r), minutes: r.minutes, me: r.me, streak: r.streak, live: r.live })),
    friends: raw.friends,
    my: raw.my,
  };
}

// ---------- One copy for the tab ----------
// The page, the nav badge and the floating bar all read the same state, so they never disagree and it's loaded once.

type Store = { state: LockInState | null; error: string; sample: boolean };
let store: Store = { state: null, error: "", sample: false };
const watchers = new Set<() => void>();
let loading: Promise<void> | null = null;
let again = false;
let expiry: ReturnType<typeof setTimeout> | undefined;

function set(next: Partial<Store>) {
  store = { ...store, ...next };
  for (const watcher of [...watchers]) watcher();
  armExpiry();
}

// When my session, or the next friend's, runs out, ask again: nothing pings for a session that ends by itself
function armExpiry() {
  clearTimeout(expiry);
  const state = store.state;
  if (!state || store.sample) return;
  const ends = [state.mine?.ends_at, ...state.live.map((p) => p.ends_at)].flatMap((at) => (at ? [new Date(at).getTime()] : []));
  if (ends.length === 0) return;
  const wait = Math.min(...ends) - serverNow(state) + 800;
  expiry = setTimeout(() => void refreshLockIn(), Math.max(1000, Math.min(wait, 2 ** 31 - 1)));
}

export const serverNow = (state: Pick<LockInState, "offset">) => Date.now() + state.offset;

// Load it again. Calls that overlap share one request, plus one more after it for whatever changed meanwhile.
export function refreshLockIn(): Promise<void> {
  if (!supabaseConfigured || store.sample) return Promise.resolve();
  if (loading) {
    again = true;
    return loading;
  }
  const load = (async () => {
    do {
      again = false;
      const { data, error } = await supabase.rpc("lock_in_state");
      const raw = data as Raw | null;
      if (error) set({ error: `Couldn't load Lock in: ${error.message}` });
      // Anything but the shape lock_in_state() returns (a database from before its migration) is an error, not a crash
      else if (!raw || !Array.isArray(raw.live) || !Array.isArray(raw.board) || !raw.my) set({ error: "Couldn't load Lock in." });
      else set({ state: fromRaw(raw), error: "" });
    } while (again);
  })().finally(() => {
    loading = null;
  });
  loading = load;
  return load;
}

// Someone else logged in on this tab: never show the last person's
export function forgetLockIn() {
  clearTimeout(expiry);
  store = { state: null, error: "", sample: false };
  for (const watcher of [...watchers]) watcher();
}

function subscribe(watcher: () => void) {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

// The state, kept fresh while anything on screen uses it: loaded when first asked for, again on a "lock_in" ping
// and when the tab comes back.
export function useLockIn(userId: string | undefined): Store {
  const value = useSyncExternalStore(subscribe, () => store);
  useEffect(() => {
    if (!userId || !supabaseConfigured) return;
    void refreshLockIn();
    const stop = listenLive(userId, (ping) => {
      if (ping.kind === "lock_in" || (ping.kind === "connected" && ping.after !== "first")) void refreshLockIn();
    });
    const onVisible = () => document.visibilityState === "visible" && void refreshLockIn();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId]);
  return value;
}

// ---------- Actions ----------

export type StartOptions = { minutes: number; deadlineId?: string | null; course?: string | null; hidden?: boolean };

export async function startLockIn({ minutes, deadlineId = null, course = null, hidden = false }: StartOptions): Promise<void> {
  if (store.sample) {
    const now = Date.now();
    const mine: Session = {
      id: now,
      course,
      deadline_id: deadlineId,
      started_at: new Date(now).toISOString(),
      ends_at: new Date(now + minutes * 60_000).toISOString(),
      hidden,
    };
    set({ state: { ...store.state!, mine } });
    return;
  }
  const { data, error } = await supabase.rpc("start_lock_in", {
    p_minutes: minutes,
    p_deadline: deadlineId,
    p_course: deadlineId ? null : course,
    p_hidden: hidden,
  });
  if (error) throw new Error(error.message);
  if (store.state) set({ state: { ...store.state, mine: data as Session } });
  void refreshLockIn();
}

// Ends it and returns the session with the minutes it counted for, or null if nothing was running
export async function endLockIn(): Promise<(Session & { minutes: number }) | null> {
  if (store.sample) {
    const mine = store.state?.mine;
    if (!mine) return null;
    const ended = { ...mine, ends_at: new Date().toISOString() };
    const done = { ...ended, minutes: countedMinutes(ended, Date.now()) };
    set({ state: { ...store.state!, mine: null, last: done } });
    return done;
  }
  const { data, error } = await supabase.rpc("end_lock_in");
  if (error) throw new Error(error.message);
  const ended = data as Session | null;
  const done = ended && { ...ended, minutes: countedMinutes(ended, new Date(ended.ends_at).getTime()) };
  if (store.state) set({ state: { ...store.state, mine: null, last: done ?? store.state.last } });
  void refreshLockIn();
  return done;
}

export async function extendLockIn(minutes = EXTEND_MINUTES): Promise<void> {
  if (store.sample) {
    const mine = store.state?.mine;
    if (!mine) return;
    const cap = new Date(mine.started_at).getTime() + MAX_MINUTES * 60_000;
    const ends = Math.min(new Date(mine.ends_at).getTime() + minutes * 60_000, cap);
    set({ state: { ...store.state!, mine: { ...mine, ends_at: new Date(ends).toISOString() } } });
    return;
  }
  const { data, error } = await supabase.rpc("extend_lock_in", { p_minutes: minutes });
  if (error) throw new Error(error.message);
  if (store.state) set({ state: { ...store.state, mine: data as Session } });
}

// ---------- Time ----------

// Whole minutes a session counts for at `now` (ms): the same rule as public.lock_in_minutes()
export function countedMinutes(session: Pick<Session, "started_at" | "ends_at">, now: number): number {
  const start = new Date(session.started_at).getTime();
  const end = new Date(session.ends_at).getTime();
  if (end <= now && end - start < MIN_COUNTED * 60_000) return 0;
  return Math.max(0, Math.floor((Math.min(end, now) - start) / 60_000));
}

// How long a session has run so far, in ms, by the server's clock: what the timer shows
export function elapsedMs(session: Pick<Session, "started_at" | "ends_at">, state: Pick<LockInState, "offset">, now = Date.now()): number {
  return Math.max(0, Math.min(now + state.offset, new Date(session.ends_at).getTime()) - new Date(session.started_at).getTime());
}

// Can "+25 min" still add anything?
export function canExtend(session: Session): boolean {
  return new Date(session.ends_at).getTime() < new Date(session.started_at).getTime() + MAX_MINUTES * 60_000;
}

// "42:10", or "1:02:10" from an hour
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// "45 min", "1h 45m", "2h"
export function spoken(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

// ---------- Remembered on this device ----------

const HIDE_KEY = "cohort:lockin-hide";
const LENGTH_KEY = "cohort:lockin-length";
const SEEN_KEY = "cohort:lockin-seen";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // Storage blocked: the defaults are used each time
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: see read
  }
}

export const savedHidden = () => read(HIDE_KEY) === "1";
export const saveHidden = (hidden: boolean) => write(HIDE_KEY, hidden ? "1" : "0");
export const savedLength = () => {
  const n = Number(read(LENGTH_KEY));
  return LENGTHS.includes(n) ? n : 50;
};
export const saveLength = (minutes: number) => write(LENGTH_KEY, String(minutes));

// "Session complete" shows once per session: the last one I've been shown it for. A session that ran out while
// Cohort was closed still gets its moment the next time it opens, as long as that's the same day.
const FRESH_MS = 8 * 3_600_000;
export function unseenFinish(state: LockInState): (Session & { minutes: number }) | null {
  const last = state.last;
  if (!last || state.mine || last.minutes < MIN_COUNTED) return null;
  if (serverNow(state) - new Date(last.ends_at).getTime() > FRESH_MS) return null;
  return Number(read(SEEN_KEY)) >= last.id ? null : last;
}
export const markFinishSeen = (id: number) => write(SEEN_KEY, String(id));

// ---------- A made-up board ----------
// For looking at the page with people on it before any friends have locked in: ?preview=1 on a preview deploy or a
// local copy, never on mycohort.ca, where made-up people would look real (the same rule as the invite contest's
// preview). Also what a local copy with no Supabase keys shows. Starting and ending work, on this device only.
export const previewAllowed = () => !/(^|\.)mycohort\.ca$/.test(window.location.hostname);

export function showSample() {
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const ahead = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const person = (emoji: string | null, color: number) => fromRow({ avatar_emoji: emoji, avatar_color: color, avatar_photo: null });
  clearTimeout(expiry);
  store = {
    error: "",
    sample: true,
    state: {
      offset: 0,
      mine: null,
      last: null,
      live: [
        { name: "Maya", look: person("🦊", 2), course: "CMPUT 204", started_at: ago(42), ends_at: ahead(48), conversationId: null, streak: 6 },
        { name: "Jordan", look: person(null, 5), course: "STAT 151", started_at: ago(17), ends_at: ahead(33), conversationId: null, streak: 2 },
        { name: "Priya", look: person("🍵", 8), course: null, started_at: ago(71), ends_at: ahead(19), conversationId: null, streak: 0 },
      ],
      courses: [
        { course: "CMPUT 204", count: 9 },
        { course: "MATH 125", count: 4 },
      ],
      board: [
        { name: "Maya", look: person("🦊", 2), minutes: 612, me: false, streak: 6, live: true },
        { name: "You", look: person(null, 0), minutes: 455, me: true, streak: 0, live: false },
        { name: "Priya", look: person("🍵", 8), minutes: 390, me: false, streak: 0, live: true },
        { name: "Jordan", look: person(null, 5), minutes: 205, me: false, streak: 2, live: true },
        { name: "Liam", look: person("⚡", 10), minutes: 90, me: false, streak: 0, live: false },
      ],
      friends: 5,
      my: { today: 75, week: 455, streak: 4, sessions: 23 },
    },
  };
  for (const watcher of [...watchers]) watcher();
}
