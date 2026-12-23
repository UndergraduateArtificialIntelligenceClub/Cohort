import { useEffect, useState, useSyncExternalStore } from "react";
import { supabase, supabaseConfigured } from "./supabase";

// Coins, weekly quests and badges. No UI here; pages/Rewards.tsx, components/CoinPill.tsx and the calendar call
// these. Every coin is worked out by the database (supabase/migrations/20261216130000_coins_quests_badges.sql);
// the app only reads its balance and asks to claim. The words for each quest and badge live here, with the same
// keys as the migration's quest_pool() and badge_progress().

// What pays, for the "How to earn" list. Same numbers as the migration, and as 20270119100000_coin_raise.sql for the
// weekly quests (quest_pool()); change them together.
export const COIN_RULES: { label: string; coins: string }[] = [
  { label: "A school deadline ticked on time", coins: "10" },
  { label: "A midterm or final on your calendar a week ahead, ticked on time", coins: "25" },
  { label: "Finished 3 or more days early", coins: "+5" },
  { label: "Your whole Today list, 3 things or more", coins: "15" },
  { label: "Streak of 5, 10, 25, 50, 100 (each term)", coins: "25–400" },
  { label: "A weekly quest", coins: "40–100" },
  { label: "A starter quest, once each", coins: "15–30" },
  { label: "A new badge", coins: "50" },
  // Decided by the team for each report on /admin (review_bug_report() in 20261225100000_bug_reports.sql)
  { label: "A real bug you report (Report a bug, at the bottom of the page), by how big it is", coins: "Up to 1000" },
];

// The fine print under COIN_RULES, the same rules as tick_payout() in
// supabase/migrations/20261223100000_tick_payout_badges.sql
export const COIN_FINE_PRINT =
  "A tick pays when the deadline was on your calendar before the day you tick it (in your first 3 days, the same day is fine), for up to 12 a day and 20 a week. Unticking or deleting it takes those coins back.";

// ---------- Why a tick paid nothing ----------

// What tick_payout() decided for one of my deadlines: the coins, or why there weren't any
export type TickPayout = { amount: number; reason: string };

export async function tickPayout(deadlineId: string): Promise<TickPayout | null> {
  const { data, error } = await supabase.rpc("my_tick_payout", { p_deadline: deadlineId });
  // Before the migration has run there's no answer, and the line just says nothing
  if (error) return null;
  return ((data as TickPayout[] | null) ?? [])[0] ?? null;
}

// The line under a tick that paid nothing, for the reasons worth explaining. Late and personal ones already say
// what they are on the line itself.
export function payoutLine(reason: string): string | null {
  switch (reason) {
    case "added-today":
      return "No coins for this one: it was added today. Ticks pay once something's been on your calendar a day.";
    case "added-on-due-day":
      return "No coins for this one: it was added on the day it was due.";
    case "daily-limit":
      return "That's 12 paid ticks today. Ticks pay again tomorrow.";
    case "weekly-limit":
      return "That's 20 paid ticks this week. Ticks pay again on Monday.";
    default:
      return null;
  }
}

export type QuestKey =
  | "on-time-3" | "on-time-5" | "early-1" | "exam-prep"
  | "plan-3-days" | "clear-plan" | "plan-5-things"
  | "send-stickers" | "make-sticker" | "share-deadline" | "plan-session" | "join-session";

export const QUESTS: Record<QuestKey, { title: string; hint: string; to: string }> = {
  "on-time-3": { title: "Finish 3 deadlines on time", hint: "Tick them on or before the day they're due.", to: "/" },
  "on-time-5": { title: "Finish 5 deadlines on time", hint: "A big week. Tick each one on time.", to: "/" },
  "early-1": { title: "Finish something 3 days early", hint: "Tick a deadline 3 or more days before it's due.", to: "/" },
  "exam-prep": { title: "Plan study time for an exam", hint: "Add a midterm or final to Today from the planner.", to: "/?view=plan" },
  "plan-3-days": { title: "Plan 3 days this week", hint: "Add to your Today list on 3 different days.", to: "/?view=plan" },
  "clear-plan": { title: "Clear your whole Today list", hint: "3 things or more, all ticked.", to: "/?view=plan" },
  "plan-5-things": { title: "Tick off 5 things in your planner", hint: "Anything on Today or Later.", to: "/?view=plan" },
  "send-stickers": { title: "Send 3 stickers", hint: "Make your own from a photo in any chat.", to: "/classmates" },
  "make-sticker": { title: "Make a sticker", hint: "Chat → sticker button → Make one.", to: "/classmates" },
  "share-deadline": { title: "Share a deadline in a chat", hint: "Chat → + → Share a deadline.", to: "/classmates" },
  "plan-session": { title: "Plan a study session", hint: "Chat → + → Plan a session.", to: "/classmates" },
  "join-session": { title: "Join a classmate's session", hint: "Tap Going on a session someone planned.", to: "/classmates" },
};

// One-time quests for getting going, above the weekly ones until they're all claimed. Same keys, goals and rewards
// as starter_quest_pool() (newest copy in supabase/migrations/20270117100000_starter_all_courses_reminders.sql), in
// the same order. "Add all your courses" has each person's own goal: how many courses they said they take
// (lib/courseCount.ts), or 3.
export type StarterKey =
  | "add-course"
  | "all-courses"
  | "reminders-on"
  | "first-on-time"
  | "plan-today"
  | "pick-picture"
  | "find-classmate"
  | "say-hi";

export const STARTER_QUESTS: Record<StarterKey, { title: string; hint: string; to: string }> = {
  "add-course": { title: "Add your first course", hint: "Upload a syllabus, or use one a classmate shared.", to: "/upload" },
  "all-courses": {
    title: "Add all your courses",
    hint: "Every course you're taking this term, so nothing sneaks up on you.",
    to: "/upload",
  },
  "reminders-on": {
    title: "Turn on reminders",
    hint: "Hear about deadlines the evening before. On iPhone, add Cohort to your Home Screen first.",
    to: "/account#notifications",
  },
  "first-on-time": {
    title: "Finish a deadline on time",
    hint: "Tick one off on or before its day. It has to be on your calendar before the day it's due.",
    to: "/",
  },
  "plan-today": { title: "Plan your day", hint: "Add something to Today in the planner.", to: "/?view=plan" },
  "pick-picture": { title: "Pick a profile picture", hint: "An emoji or a photo, from Manage account.", to: "/account" },
  "find-classmate": { title: "Find a study buddy", hint: "Find a buddy in one of your courses, or add a friend.", to: "/classmates" },
  "say-hi": { title: "Say hi", hint: "Send your first message in a chat.", to: "/classmates" },
};

export type StarterQuest = { key: StarterKey; goal: number; reward: number; progress: number; claimed: boolean };

export type Quest = {
  key: QuestKey;
  kind: "school" | "plan" | "social";
  goal: number;
  reward: number;
  progress: number;
  claimed: boolean;
  week_start: string;
};

export type BadgeKey =
  | "first-course" | "on-time-10" | "on-time-50" | "on-time-100" | "streak-10" | "streak-25" | "early-10"
  | "exams-5" | "planner-7" | "quests-10" | "classmates-3" | "classmates-10" | "host-3" | "sticker-5"
  | "trendsetter" | "collector" | "first-100" | "first-500" | "secret";

// glyph: the badge's mark, drawn by components/BadgeMark.tsx. tier sets its finish. hidden: until it's earned, the
// badge shows as "???" with "?" for how to get it (badgeMeta()).
export type BadgeMeta = { name: string; how: string; glyph: string; tier: "bronze" | "silver" | "gold" | "holo" | "founder" | "void"; hidden?: boolean };

export const BADGES: Record<BadgeKey, BadgeMeta> = {
  "first-course": { name: "First steps", how: "Put your first course on Cohort", glyph: "✦", tier: "bronze" },
  "on-time-10": { name: "On it", how: "Finish 10 deadlines on time", glyph: "10", tier: "bronze" },
  "on-time-50": { name: "Locked in", how: "Finish 50 deadlines on time", glyph: "50", tier: "silver" },
  "on-time-100": { name: "Unstoppable", how: "Finish 100 deadlines on time", glyph: "100", tier: "gold" },
  "streak-10": { name: "On a roll", how: "Reach a 10 on-time streak", glyph: "🔥", tier: "silver" },
  "streak-25": { name: "Can't stop", how: "Reach a 25 on-time streak", glyph: "⚡", tier: "gold" },
  "early-10": { name: "Early bird", how: "Finish 10 things 3+ days early", glyph: "☀", tier: "silver" },
  "exams-5": { name: "Exam survivor", how: "Get through 5 midterms or finals", glyph: "✎", tier: "silver" },
  "planner-7": { name: "Planner", how: "Clear your Today list on 7 days", glyph: "☰", tier: "bronze" },
  "quests-10": { name: "Questor", how: "Finish 10 weekly quests", glyph: "◆", tier: "gold" },
  "classmates-3": { name: "Study circle", how: "Really chat with 3 classmates", glyph: "◎", tier: "bronze" },
  "classmates-10": { name: "Social butterfly", how: "Really chat with 10 classmates", glyph: "❋", tier: "gold" },
  "host-3": { name: "Host", how: "Plan 3 sessions with 2+ going", glyph: "⌂", tier: "silver" },
  "sticker-5": { name: "Sticker artist", how: "Make 5 stickers", glyph: "✂", tier: "bronze" },
  trendsetter: { name: "Trendsetter", how: "Have your stickers saved 5 times", glyph: "★", tier: "holo" },
  collector: { name: "Collector", how: "Own 5 things from the shop", glyph: "❖", tier: "holo" },
  // From your member number (20261230150000_member_numbers_secret_badge.sql): #1 to #100, then #101 to #500. Only
  // listed to the people who have them.
  // Its mark is the number they joined as (#1 shows "1"), wherever it's known: badgeGlyph()
  // Its own finish, "founder" (index.css): black and still, no rainbow, because being early is quiet status
  "first-100": { name: "First 100", how: "One of the first 100 people on Cohort", glyph: "#", tier: "founder" },
  "first-500": { name: "First 500", how: "One of the first 500 people on Cohort", glyph: "500", tier: "gold" },
  // From the vault (pages/Vault.tsx). Even once it's earned it stays a "?": a black, ominous mark with no name, and
  // the only words anyone sees are "Found the secret". Never say how in the app.
  secret: { name: "???", how: "Found the secret", glyph: "?", tier: "void", hidden: true },
};

const UNKNOWN: Omit<BadgeMeta, "tier"> = { name: "???", how: "?", glyph: "?" };

// What to show for a badge: a hidden one is "???" until it's earned
export function badgeMeta(badge: BadgeKey, earned: boolean): BadgeMeta {
  const meta = BADGES[badge];
  return meta.hidden && !earned ? { ...meta, ...UNKNOWN } : meta;
}

// My member number (#37), or null before 20261230150000_member_numbers_secret_badge.sql has run. Asked once per
// login and kept: it never changes.
let memberNumber: { user: string | undefined; number: Promise<number | null> } | null = null;

export async function loadMemberNumber(): Promise<number | null> {
  const user = supabaseConfigured ? (await supabase.auth.getSession()).data.session?.user.id : undefined;
  if (!memberNumber || memberNumber.user !== user) {
    memberNumber = {
      user,
      number: Promise.resolve(supabase.rpc("my_member_number")).then(({ data, error }) =>
        !error && typeof data === "number" ? data : null,
      ),
    };
  }
  return memberNumber.number;
}

// The same, for components: null until it's loaded
export function useMemberNumber(): number | null {
  const [number, setNumber] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    loadMemberNumber().then((n) => live && setNumber(n)).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return number;
}

// The vault's word (pages/Vault.tsx, `unlock <word>`). True if it was right; then syncRewards() hands out the badge.
export async function trySecretCode(code: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("try_secret_code", { p_code: code });
  if (error) return false;
  return data === true;
}

export type Badge = { badge: BadgeKey; goal: number; progress: number; earned_at: string | null };

// ---------- The balance, shared by the nav pill and the Locker page ----------

let balance: number | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

// Another login on this tab (logging out doesn't reload the page): forget the last person's balance
let coinsUser: string | undefined;
if (supabaseConfigured) {
  supabase.auth.onAuthStateChange((_event, session) => {
    const id = session?.user.id;
    if (id === coinsUser) return;
    coinsUser = id;
    setTimeout(() => {
      balance = null;
      emit();
      ready = 0;
      readyLoaded = false;
      readyListeners.forEach((l) => l());
      if (id && listeners.size > 0) refreshCoins().catch(() => {});
    }, 0);
  });
}

export function setBalance(value: number) {
  balance = value;
  emit();
}

export async function refreshCoins(): Promise<number> {
  if (!supabaseConfigured) return 0;
  const { data, error } = await supabase.rpc("my_coins");
  if (error) throw new Error(`Couldn't load your coins: ${error.message}`);
  setBalance(data as number);
  return data as number;
}

// The balance, loading it the first time something asks. null until it's known (or when the coins migration
// hasn't run yet, so the pill just doesn't show).
export function useCoins(): number | null {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => balance,
  );
  useEffect(() => {
    if (balance === null) refreshCoins().catch(() => {});
  }, []);
  return value;
}

// ---------- Quests ready to claim, for the dot on the coin pill (components/CoinPill.tsx) ----------

let ready = 0;
let readyLoaded = false;
const readyListeners = new Set<() => void>();
// Each quest's progress the last time they were loaded, to say what just moved (questNews)
let lastProgress: Map<string, number> | null = null;
let news: QuestNews | null = null;
let inFlight: Promise<void> | null = null;

// A quest that just moved: done and ready to claim, or one step closer
export type QuestNews = { title: string; reward: number; progress: number; goal: number; done: boolean };

export function refreshQuestsReady(): Promise<void> {
  if (!supabaseConfigured) return Promise.resolve();
  readyLoaded = true;
  // Calls that land together share one load, so the news isn't worked out against itself
  inFlight ??= Promise.all([loadQuests(), loadStarterQuests().catch(() => [] as StarterQuest[])])
    .then(([quests, starters]) => {
      const all = [
        ...starters.map((q) => ({ ...q, id: `s:${q.key}`, title: STARTER_QUESTS[q.key].title })),
        ...quests.map((q) => ({ ...q, id: `w:${q.key}`, title: QUESTS[q.key].title })),
      ];
      ready = all.filter((q) => q.progress >= q.goal && !q.claimed).length;
      if (lastProgress) {
        const moved = all.filter((q) => !q.claimed && q.progress > (lastProgress!.get(q.id) ?? q.progress));
        // A finished one is the news; otherwise the one closest to done
        const pick =
          moved.find((q) => q.progress >= q.goal) ?? moved.sort((a, b) => b.progress / b.goal - a.progress / a.goal)[0];
        news = pick
          ? { title: pick.title, reward: pick.reward, progress: pick.progress, goal: pick.goal, done: pick.progress >= pick.goal }
          : null;
      }
      lastProgress = new Map(all.map((q) => [q.id, q.progress]));
      readyListeners.forEach((l) => l());
    })
    .catch(() => {})
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

// After something that might have moved a quest (a tick, a planner tick, a sticker): the quest it moved, if any
export async function questNews(): Promise<QuestNews | null> {
  // A load that started before the change was saved wouldn't see it: let it finish, then load again
  if (inFlight) await inFlight;
  news = null;
  await refreshQuestsReady();
  return news;
}

// The second line after a tick for quest news
export function questLine(n: QuestNews): string {
  return n.done ? `Quest done: ${n.title}. Tap your coins to claim ${n.reward}.` : `${n.title}: ${n.progress}/${n.goal}`;
}

export function useQuestsReady(): number {
  const value = useSyncExternalStore(
    (l) => {
      readyListeners.add(l);
      return () => readyListeners.delete(l);
    },
    () => ready,
  );
  useEffect(() => {
    if (!readyLoaded) refreshQuestsReady();
  }, []);
  return value;
}

// After something that might have paid (a tick, a planner tick): fetch the new balance and say how much it went up.
// Quests are checked separately, with questNews().
export async function coinsAfter(): Promise<number> {
  const before = balance;
  const after = await refreshCoins().catch(() => before ?? 0);
  return before === null ? 0 : after - before;
}

// ---------- Quests and badges ----------

export async function loadQuests(): Promise<Quest[]> {
  const { data, error } = await supabase.rpc("my_quests");
  if (error) throw new Error(`Couldn't load this week's quests: ${error.message}`);
  return (data as Quest[]).filter((q) => q.key in QUESTS);
}

export async function claimQuest(key: QuestKey): Promise<void> {
  const { data, error } = await supabase.rpc("claim_quest", { p_key: key });
  if (error) throw new Error(error.message);
  setBalance(data as number);
  refreshQuestsReady();
}

// Empty before the starter quests migration has run
export async function loadStarterQuests(): Promise<StarterQuest[]> {
  const { data, error } = await supabase.rpc("my_starter_quests");
  if (error) throw new Error(`Couldn't load your starter quests: ${error.message}`);
  return (data as StarterQuest[]).filter((q) => q.key in STARTER_QUESTS);
}

export async function claimStarterQuest(key: StarterKey): Promise<void> {
  const { data, error } = await supabase.rpc("claim_starter_quest", { p_key: key });
  if (error) throw new Error(error.message);
  setBalance(data as number);
  refreshQuestsReady();
}

// Earn any badges reached since last time; returns the new ones so the page can celebrate them
export async function syncRewards(): Promise<BadgeKey[]> {
  const { data, error } = await supabase.rpc("sync_rewards");
  if (error) throw new Error(`Couldn't check your badges: ${error.message}`);
  refreshCoins().catch(() => {});
  return (data as { badge: BadgeKey }[]).map((r) => r.badge).filter((b) => b in BADGES);
}

export async function loadBadges(): Promise<Badge[]> {
  const { data, error } = await supabase.rpc("my_badges");
  if (error) throw new Error(`Couldn't load your badges: ${error.message}`);
  return (data as Badge[]).filter((b) => b.badge in BADGES);
}

export type LedgerRow = { id: number; amount: number; reason: string; ref: string; created_at: string };

export async function loadLedger(): Promise<LedgerRow[]> {
  const { data, error } = await supabase
    .from("coin_ledger")
    .select("id, amount, reason, ref, created_at")
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) throw new Error(`Couldn't load your coin history: ${error.message}`);
  return data as LedgerRow[];
}

// "+10 · Deadline on time" for the history list
export function ledgerLabel(row: LedgerRow): string {
  switch (row.reason) {
    case "deadline":
      return "Deadline on time";
    case "streak":
      return `Streak of ${row.ref.split(":")[1] ?? ""}`;
    case "planner":
      return "Cleared your Today list";
    case "quest":
      return QUESTS[row.ref.split(":")[1] as QuestKey]?.title ?? "Weekly quest";
    case "starter":
      return STARTER_QUESTS[row.ref as StarterKey]?.title ?? "Starter quest";
    case "badge":
      return `Badge: ${BADGES[row.ref as BadgeKey]?.name ?? row.ref}`;
    case "welcome":
      return "Welcome to the shop";
    case "purchase":
      return "Bought something";
    case "bug_report":
      return "Bug report: thank you";
    case "refund":
      // A price that went down (20270103110000_price_by_rarity_trim_shop.sql) pays back the difference
      return row.ref.includes(":price-") ? "Refund: an item got cheaper" : "Refund: an item left the shop";
    default:
      return row.reason;
  }
}

// Days until the quests change (Monday, Edmonton)
export function questsResetIn(weekStart: string, today: string): number {
  const end = new Date(`${weekStart}T00:00:00Z`).getTime() + 7 * 86400000;
  return Math.max(1, Math.round((end - new Date(`${today}T00:00:00Z`).getTime()) / 86400000));
}
