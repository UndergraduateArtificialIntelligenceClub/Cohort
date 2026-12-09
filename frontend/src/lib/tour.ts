import { useSyncExternalStore } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";
import { NEW_FOR_MS } from "./welcome";

// The guided tour: after the welcome cards (components/Welcome.tsx), the first time a new account opens each tab,
// a few tips point at the real buttons on it, one at a time (components/PageTips.tsx). Short on purpose: a long
// tour of everything at once mostly gets skipped, while two to five tips on the page you've just opened get read.
// "Replay the tour" in the account menu shows the welcome cards and every tab's tips again.
//
// Which tabs' tips someone has seen is kept in the account (user_metadata.tour_seen), like the welcome cards, so a
// second phone doesn't show them again, and on this device in case saving that fails.

export type TourPage = "calendar" | "upload" | "classmates" | "locker";

// target: a CSS selector for what the tip points at. The first match that's on screen is used, so a step can name
// the phone's and the computer's version of a control, and a step whose target isn't there (no deadlines yet, a
// section that's hidden) is skipped instead of breaking the tour. Prefer a [data-tour] marker on the element,
// which a redesign is less likely to drop than a class name.
export type TourStep = { target: string; title: string; body: string };

export const TOURS: Record<TourPage, TourStep[]> = {
  calendar: [
    {
      target: '[data-tour="nav-tabs"]',
      title: "Your tabs",
      body: "Calendar is home. Upload adds a syllabus, Classmates finds study buddies, and the Locker has your coins and quests. Each tab shows a few tips like these the first time you open it.",
    },
    {
      target: '[data-tour="cal-start"]',
      title: "Start with a syllabus",
      body: "Upload one and Cohort finds every due date and exam in it. You check them before anything is saved.",
    },
    {
      target: ".ag-row:not(.is-done) .ag-tick, .side-row:not(.is-done) .tick",
      title: "Tick it off",
      body: "Tick a deadline when it's done. Finishing on time earns coins and keeps your streak going.",
    },
    {
      target: '[data-tour="cal-add"]',
      title: "Add your own",
      body: "Add a deadline or exam yourself, or something personal like a shift. Personal events are only on your calendar and never earn coins.",
    },
    {
      target: '[data-tour="cal-views"]',
      title: "Three ways to look",
      body: "List shows what's coming up, Month shows the grid, and Plan turns your deadlines into small to-dos for today.",
    },
    {
      target: '[data-tour="cal-side"]',
      title: "Plan your day",
      body: "This week lists what's due soon. Plan turns your deadlines into small to-dos for today.",
    },
    {
      target: '[data-tour="cal-courses"]',
      title: "Your courses",
      body: "Show or hide each course on the calendar, and pick its color.",
    },
    {
      target: '[data-tour="nav-search"]',
      title: "Search and quick add",
      body: 'Find any deadline, jump to a page, or add a deadline just by typing it, like "cmput 174 quiz 4 fri 2pm".',
    },
  ],
  upload: [
    {
      target: '[data-tour="upload-library"]',
      title: "Check the library first",
      body: "If a classmate already shared your course's syllabus, you can use their deadlines instead of uploading your own.",
    },
    {
      target: '[data-tour="upload-file"]',
      title: "Or upload your own",
      body: "A PDF, Word file, slides or text all work. You check every date before anything goes on your calendar.",
    },
    {
      target: '[data-tour="upload-imports"]',
      title: "Already on Canvas?",
      body: "Bring in your Canvas calendar, or a calendar file (.ics) from anywhere else.",
    },
    {
      target: '[data-tour="upload-share"]',
      title: "Share with classmates",
      body: "This adds the deadlines you confirm to the course library, so classmates can use them too. Your name and email are never shown.",
    },
  ],
  classmates: [
    {
      target: '[data-tour="classmates-spaces"]',
      title: "A space for each course",
      body: "Every course you've added gets its own space, plus one for friends. Pick one to see just its chats.",
    },
    {
      target: '[data-tour="classmates-find"]',
      title: "Find a study buddy",
      body: "Get paired with a classmate in the same course who's also looking. Only your first name is shared, and you can block anyone.",
    },
    {
      target: '[data-tour="classmates-friend"]',
      title: "Add friends",
      body: "Share your invite link or QR code to chat with friends. Friend chats stay after the term ends.",
    },
  ],
  locker: [
    {
      target: '[data-tour="locker-coins"]',
      title: "Your coins",
      body: "You earn coins by finishing school deadlines on time. How to earn lists every way. Coins can't be bought with money.",
    },
    {
      target: '[data-tour="locker-starters"]',
      title: "Starter quests",
      body: "Try each part of Cohort once and claim coins for it.",
    },
    {
      target: '[data-tour="locker-tabs"]',
      title: "Quests, Shop and Badges",
      body: "Quests change every week. Spend coins in the Shop on themes, frames and fonts, and collect badges along the way.",
    },
  ],
};

// Which tab's tips an address shows, if any
export function tourPageOf(pathname: string): TourPage | null {
  if (pathname === "/") return "calendar";
  if (pathname === "/upload") return "upload";
  if (pathname === "/classmates") return "classmates";
  if (pathname === "/locker") return "locker";
  return null;
}

// ---------- Who has seen what ----------
// Kept here for the session (so Replay takes effect at once, before the account has saved it), starting from the
// account and this device.

type Meta = { tour_seen?: unknown; tour_replay_at?: unknown };
type State = { userId: string; seen: Set<TourPage>; replayed: boolean; replays: number };

const seenKey = (userId: string) => `cohort:tour-seen:${userId}`;
let state: State | null = null;
const listeners = new Set<() => void>();

function stateFor(user: User): State {
  if (state?.userId === user.id) return state;
  const meta = (user.user_metadata ?? {}) as Meta;
  const seen = new Set<TourPage>();
  if (Array.isArray(meta.tour_seen)) for (const page of meta.tour_seen) if (typeof page === "string") seen.add(page as TourPage);
  try {
    const local = JSON.parse(localStorage.getItem(seenKey(user.id)) ?? "[]");
    if (Array.isArray(local)) for (const page of local) seen.add(page);
  } catch {
    // Storage blocked or garbled: the account's list is enough
  }
  state = { userId: user.id, seen, replayed: Boolean(meta.tour_replay_at), replays: 0 };
  return state;
}

function changed(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function save(user: User, seen: Set<TourPage>, extra: Record<string, unknown> = {}) {
  try {
    localStorage.setItem(seenKey(user.id), JSON.stringify([...seen]));
  } catch {
    // Storage blocked: the account remembers it
  }
  if (supabaseConfigured) supabase.auth.updateUser({ data: { tour_seen: [...seen], ...extra } }).catch(() => {});
}

// Should this tab's tips show? For accounts made in the last 14 days (the same as the welcome cards), or anyone
// who pressed Replay, until they've seen that tab's.
export function useTourDue(user: User, page: TourPage | null): boolean {
  return useSyncExternalStore(subscribe, () => {
    if (!page) return false;
    const s = stateFor(user);
    const isNew = Date.now() - new Date(user.created_at).getTime() <= NEW_FOR_MS;
    return (isNew || s.replayed) && !s.seen.has(page);
  });
}

export function markTourSeen(user: User, page: TourPage) {
  const s = stateFor(user);
  if (s.seen.has(page)) return;
  const seen = new Set(s.seen).add(page);
  changed({ ...s, seen });
  save(user, seen);
}

// How many times Replay was pressed this session: App.tsx shows the welcome cards again each time
export function useTourReplays(user: User | undefined): number {
  return useSyncExternalStore(subscribe, () => (user && state?.userId === user.id ? state.replays : 0));
}

// "Replay the tour": the welcome cards again, then each tab's tips again as it's opened
export function replayTour(user: User) {
  const s = stateFor(user);
  changed({ ...s, seen: new Set(), replayed: true, replays: s.replays + 1 });
  save(user, new Set(), { tour_replay_at: new Date().toISOString() });
}

// "Skip tour": no more tips on any tab. Replay brings them back.
export function skipTour(user: User) {
  const s = stateFor(user);
  const seen = new Set<TourPage>(Object.keys(TOURS) as TourPage[]);
  changed({ ...s, seen });
  save(user, seen);
}
