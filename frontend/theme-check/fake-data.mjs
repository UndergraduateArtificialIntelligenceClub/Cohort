// A made-up student and a made-up Supabase for the theme check (check.mjs). The app is built pointing at FAKE_URL,
// and every request to it is answered here, so the screens are full (deadlines, chats, coins, the shop) the way a
// real student sees them, with no keys and no database. Nothing here is real: invented courses, names and messages.
//
// Anything the app asks for that isn't listed gets an empty list, which most screens show as their
// empty state. When a new screen needs data to be worth checking, add it to TABLES or RPCS.

import { readFileSync } from "node:fs";

export const FAKE_URL = "http://supabase.theme-check.test";
export const FAKE_KEY = "theme-check";
// supabase-js keeps the session under sb-<first part of the host>-auth-token
export const SESSION_KEY = `sb-${new URL(FAKE_URL).hostname.split(".")[0]}-auth-token`;

const ME = "00000000-0000-4000-8000-000000000001";
const RIA = "00000000-0000-4000-8000-000000000002";
const OMAR = "00000000-0000-4000-8000-000000000003";

export const USER = {
  id: ME,
  aud: "authenticated",
  role: "authenticated",
  email: "sam@example.com",
  // welcomed_at: past the welcome tour, which would cover the screen
  user_metadata: { full_name: "Sam Rivera", welcomed_at: "2026-09-01T00:00:00Z" },
  app_metadata: { provider: "email" },
  created_at: "2026-09-01T00:00:00Z",
};

// Never expires (2100), so supabase-js never tries to refresh it
export const SESSION = {
  access_token: "theme-check",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: 4102444800,
  refresh_token: "theme-check",
  user: USER,
};

// Days from today (Edmonton), so the calendar's month and the planner always have something on them
function day(offset) {
  const today = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Edmonton" }));
  today.setDate(today.getDate() + offset);
  const pad = (n) => String(n).padStart(2, "0");
  return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
}
const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();

let nextId = 1;
const deadline = (offset, course, title, category, extra = {}) => ({
  id: `00000000-0000-4000-9000-${String(nextId++).padStart(12, "0")}`,
  done: false,
  course,
  title,
  date: day(offset),
  time: null,
  category,
  source_text: course ? `${title} is due on this date.` : null,
  weight: null,
  done_at: null,
  created_at: "2026-09-05T00:00:00Z",
  ...extra,
});

const DEADLINES = [
  deadline(-6, "CMPUT 174", "Lab 3", "lab", { done: true, done_at: ago(150) }),
  deadline(-3, "MATH 125", "Assignment 4", "assignment", { done: true, done_at: ago(80), weight: 5 }),
  deadline(-1, "PSYCO 104", "Reading quiz 6", "quiz"),
  deadline(0, "CMPUT 174", "Assignment 2", "assignment", { time: "23:59", weight: 10 }),
  deadline(0, null, "Dentist", "personal", { time: "15:30" }),
  deadline(1, "ENGL 102", "Essay draft", "assignment", { weight: 15 }),
  deadline(2, "MATH 125", "Midterm 2", "midterm", { time: "09:00", weight: 20 }),
  deadline(4, "PSYCO 104", "Reading quiz 7", "quiz"),
  deadline(6, "CMPUT 174", "Lab 4", "lab"),
  deadline(9, "ENGL 102", "Presentation", "other", { weight: 10 }),
  deadline(12, "MATH 125", "Assignment 5", "assignment", { weight: 5 }),
  deadline(15, "CMPUT 174", "Final exam", "final", { time: "14:00", weight: 40 }),
  deadline(18, "PSYCO 104", "Final exam", "final", { time: "09:00", weight: 35 }),
  deadline(21, null, "Mom's birthday", "personal"),
];

const chat = (conversation_id, match_id, course, label, last_body, last_from_me, unread, hours) => ({
  conversation_id,
  kind: "pair",
  match_id,
  owner_id: null,
  course,
  label,
  created_at: "2026-10-01T00:00:00Z",
  opened_at: ago(hours),
  can_manage: false,
  can_send: true,
  member_count: 2,
  last_body,
  last_from_me,
  last_at: ago(hours),
  last_message_id: conversation_id * 100 + 4,
  last_position: 4,
  unread,
});

export const OPEN_CHAT = 11;
const CONVERSATIONS = [
  chat(OPEN_CHAT, 11, "CMPUT 174", "Ria", "library at 7? bringing snacks", false, false, 1),
  chat(12, 12, "MATH 125", "Omar", "did you get question 3?", false, true, 3),
  chat(13, 13, null, "Jules", "see you tomorrow!", true, false, 30),
];

const message = (position, sender, body, hours) => ({
  id: OPEN_CHAT * 100 + position,
  conversation_id: OPEN_CHAT,
  match_id: 11,
  position,
  sender,
  body,
  created_at: ago(hours),
  reply_to: null,
  forwarded: false,
  edited_at: null,
  deleted_at: null,
  gif_id: null,
  file_path: null,
  file_name: null,
  file_size: null,
  file_type: null,
  content_kind: null,
  sticker_id: null,
  deadline_card: null,
  session_id: null,
});

const MESSAGES = [
  message(1, RIA, "hey! are you in the 2pm lab?", 26),
  message(2, ME, "yes!! want to study for the midterm?", 25),
  message(3, RIA, "for sure. how far are you on assignment 2?", 2),
  message(4, RIA, "library at 7? bringing snacks", 1),
];

// Every quest, starter quest, badge and shop item the app knows, read from its own source, so a new one shows up here
// without anyone remembering to add it
const src = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const keysOf = (text, table) => {
  const block = text.split(`export const ${table}`)[1]?.split("\n};")[0] ?? "";
  return [...block.matchAll(/^ {2}"?([a-z0-9-]+)"?: \{/gm)].map((m) => m[1]);
};
const coins = src("lib/coins.ts");
const shop = src("lib/shop.ts");
const RARITIES = ["common", "uncommon", "rare", "epic", "legendary", "mythical"];
const ITEMS = [...shop.matchAll(/\{ id: "([a-z0-9-]+)", kind: "([a-z_]+)"/g)].map(([, id, kind], i) => ({
  id,
  kind,
  price: 100 * (1 + (i % 6)),
  needs_badge: null,
  rarity: RARITIES[i % 6],
  sold_from: null,
  sold_until: null,
  earned_only: false,
}));

const QUESTS = keysOf(coins, "QUESTS").slice(0, 4).map((key, i) => ({
  key,
  kind: "school",
  goal: 3,
  reward: 40,
  progress: i % 4,
  claimed: i === 3,
  week_start: day(-((new Date().getDay() + 6) % 7)),
}));
const STARTER = keysOf(coins, "STARTER_QUESTS").map((key, i) => ({ key, goal: 1, reward: 50, progress: i < 2 ? 1 : 0, claimed: i < 1 }));
const BADGES = keysOf(coins, "BADGES").map((badge, i) => ({
  badge,
  goal: 10,
  progress: i % 3 === 0 ? 10 : i % 10,
  earned_at: i % 3 === 0 ? "2026-11-01T00:00:00Z" : null,
}));

// GET /rest/v1/<table>, by table. Rows only: filters in the query are ignored.
const TABLES = {
  terms_acceptances: [{ version: "2026-12-01" }],
  deadlines: DEADLINES,
  course_colors: [
    { course: "CMPUT 174", color: 0 },
    { course: "MATH 125", color: 3 },
    { course: "PSYCO 104", color: 6 },
    { course: "ENGL 102", color: 9 },
  ],
  todos: [
    { id: 1, list: "today", body: "Work on Assignment 2", done_at: null, deadline_id: DEADLINES[3].id, at: null },
    { id: 2, list: "today", body: "Review lecture 14 notes", done_at: ago(2), deadline_id: null, at: null },
    { id: 3, list: "later", body: "Email TA about lab marks", done_at: null, deadline_id: null, at: null },
  ],
  profiles: [{ avatar_emoji: null, avatar_color: 2, avatar_photo: null, display_name: null, bio: "Second year, science." }],
  shop_items: ITEMS,
  owned_items: ITEMS.filter((_, i) => i % 3 === 0).map((item) => ({ item_id: item.id })),
  // The app asks for the newest first, then turns them around
  study_messages: [...MESSAGES].reverse(),
  notification_settings: [],
};

// The Lock in tab (lock_in_state()): two people at it now, a classmate count, and a week board with a streak
const person = (name, emoji, color) => ({ name, emoji, color, photo: null });
const LOCK_IN = {
  now: new Date().toISOString(),
  mine: null,
  last: null,
  live: [
    { ...person("Ria", "🦊", 4), course: "CMPUT 174", started_at: ago(0.7), ends_at: ago(-0.8), conversation_id: 11, streak: 4 },
    { ...person("Omar", null, 7), course: null, started_at: ago(0.3), ends_at: ago(-0.5), conversation_id: 12, streak: 0 },
  ],
  courses: [{ course: "MATH 125", count: 6 }],
  board: [
    { ...person("Ria", "🦊", 4), minutes: 505, me: false, streak: 4, live: true },
    { ...person("You", null, 2), minutes: 340, me: true, streak: 0, live: false },
    { ...person("Omar", null, 7), minutes: 95, me: false, streak: 0, live: true },
  ],
  friends: 2,
  my: { today: 50, week: 340, streak: 3, sessions: 12 },
};

// A course link's page (public_course()): the library's entry for one course
const PUBLIC_COURSE = {
  course: "CMPUT 174",
  instructor: "Dr. Example",
  classmates: 41,
  sections: 1,
  updated_at: ago(30),
  deadlines: DEADLINES.filter((d) => d.course === "CMPUT 174").map(({ title, date, time, category, weight }) => ({ title, date, time, category, weight })),
};

// POST /rest/v1/rpc/<name>
const RPCS = {
  lock_in_state: LOCK_IN,
  public_course: PUBLIC_COURSE,
  my_coins: 340,
  my_member_number: 42,
  my_quests: QUESTS,
  my_starter_quests: STARTER,
  my_badges: BADGES,
  sync_rewards: [],
  my_study_conversations: CONVERSATIONS,
  study_buddy_unread_count: 1,
};

// PostgREST's simple filters (position=gt.4, conversation_id=eq.11), on the columns a row has. Without them a chat
// asking for messages after the last one it has, or before the first, got all of them again and showed each twice.
// user_id and the like aren't in the made-up rows, so those filters are skipped: everything is the made-up student's.
// Messages with an or=(...) filter are the edited or deleted ones, and there are none; elsewhere it's left out.
const OPS = {
  eq: (a, b) => String(a) === b,
  neq: (a, b) => String(a) !== b,
  gt: (a, b) => Number(a) > Number(b),
  gte: (a, b) => Number(a) >= Number(b),
  lt: (a, b) => Number(a) < Number(b),
  lte: (a, b) => Number(a) <= Number(b),
  is: (a, b) => String(a) === b,
};
function matches(row, params) {
  for (const [column, filter] of params) {
    if (!(column in row)) continue;
    const [op, ...rest] = filter.split(".");
    if (op in OPS && !OPS[op](row[column], rest.join("."))) return false;
  }
  return true;
}

// The fake Supabase: answers one request the way PostgREST and GoTrue would. The theme being checked is what the
// account has on (equipped_items), so the app puts it on the way it does for a real person.
export function answer(request, theme) {
  const url = new URL(request.url());
  const path = url.pathname;
  if (path === "/auth/v1/user") return { json: USER };
  if (path.startsWith("/auth/")) return { json: {} };
  if (path.startsWith("/storage/") || path.startsWith("/functions/")) return { status: 404, json: {} };

  let body;
  if (path.startsWith("/rest/v1/rpc/")) {
    const name = path.slice("/rest/v1/rpc/".length);
    // Most of the app's RPCs return a list: an empty one is "nothing yet"
    body = name in RPCS ? RPCS[name] : [];
  } else if (path.startsWith("/rest/v1/")) {
    const table = path.slice("/rest/v1/".length);
    if (request.method() !== "GET") return { json: [] };
    body = table === "equipped_items" ? [{ theme: theme ? `theme-${theme}` : null }] : (TABLES[table] ?? []);
    body = table === "study_messages" && url.searchParams.has("or") ? [] : body.filter((row) => matches(row, url.searchParams));
  } else {
    return { status: 404, json: {} };
  }
  // .single() asks for one object rather than a list
  if ((request.headers()["accept"] ?? "").includes("vnd.pgrst.object")) {
    const row = Array.isArray(body) ? body[0] : body;
    return row === undefined ? { status: 406, json: { code: "PGRST116", message: "no rows" } } : { json: row };
  }
  return { json: body };
}
