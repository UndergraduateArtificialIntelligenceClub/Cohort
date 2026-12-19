import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";

// Live updates: one private Realtime channel per tab, "user:<id>", that only that person can join
// (20261221100000_live_pings.sql). The database sends it small pings when something of theirs changes: which chat
// and which message, never what it says. Whoever is listening loads the change through the normal tables, so the
// read policies still decide what anyone sees.
//
// This used to be Postgres Changes on whole tables. Supabase checked every change against every open copy of the app,
// so each message cost a database read for everyone online, and every page held its own channels open. Now each tab
// holds one connection, the database only pings the people a change is for, and a tab that's been hidden for a
// minute lets go of its connection (Supabase bills on the most connected at once). Pushes cover that time, and
// everything listening catches up when the tab comes back.

export type LivePing =
  // Your chats or invitations changed: reload the inbox
  | { kind: "refresh" }
  // Someone you chat with started, ended or extended a lock-in (lib/lockIn.ts): ask who's locked in again
  | { kind: "lock_in" }
  // A message was sent, edited or deleted, or a reaction on it changed
  | { kind: "message" | "message_changed" | "reaction"; conversationId: number; messageId: number }
  // Listening started. after: "first", the first time since you started listening (something may have changed
  // between your own load and now); "reconnect", the connection dropped and came back; "resume", the tab was
  // hidden long enough that it let go, and it's back. After either of the last two, anything could have been missed.
  | { kind: "connected"; after: "first" | "reconnect" | "resume" };

type Listener = (ping: LivePing) => void;
type Entry = { listener: Listener; seen: boolean };

// How long a hidden tab stays connected. Long enough that checking another app for a moment doesn't drop it.
const HIDDEN_GRACE_MS = 60_000;
// When the channel can't join (Supabase's connection limit is full, or Realtime is down), how often a visible tab
// catches up instead. Realtime keeps trying to join meanwhile; chats just update a bit later rather than not at all.
const FALLBACK_MS = 20_000;

const entries = new Set<Entry>();
let user: string | null = null;
let channel: RealtimeChannel | null = null;
let joined = false;
// Set when the channel was closed because the tab was hidden: the next join is a "resume"
let paused = false;
// Realtime keeps one channel per topic, so a new one waits until the old one has finished leaving
let leaving: Promise<unknown> | null = null;
let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
let fallbackTimer: ReturnType<typeof setInterval> | undefined;

function emit(ping: LivePing) {
  for (const entry of [...entries]) {
    if (entries.has(entry)) entry.listener(ping);
  }
}

function toPing(event: string, payload: unknown): LivePing | null {
  if (event === "refresh") return { kind: "refresh" };
  if (event === "lock_in") return { kind: "lock_in" };
  if (event !== "message" && event !== "message_changed" && event !== "reaction") return null;
  const ids = payload as { conversation_id?: unknown; message_id?: unknown } | null;
  if (typeof ids?.conversation_id !== "number" || typeof ids.message_id !== "number") return null;
  return { kind: event, conversationId: ids.conversation_id, messageId: ids.message_id };
}

function hidden() {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function open() {
  if (channel || !user || entries.size === 0 || (paused && hidden())) return;
  if (leaving) {
    void leaving.then(open);
    return;
  }
  let resuming = paused;
  paused = false;
  const mine = supabase.channel(`user:${user}`, { config: { private: true } });
  channel = mine;
  mine
    .on("broadcast", { event: "*" }, ({ event, payload }) => {
      if (channel !== mine) return;
      const ping = toPing(event, payload);
      if (ping) emit(ping);
    })
    .subscribe((status) => {
      if (channel !== mine) return;
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        joined = false;
        startFallback();
      }
      if (status !== "SUBSCRIBED") return;
      joined = true;
      stopFallback();
      const again = resuming ? "resume" : "reconnect";
      resuming = false;
      for (const entry of [...entries]) {
        const after = entry.seen ? again : "first";
        entry.seen = true;
        if (entries.has(entry)) entry.listener({ kind: "connected", after });
      }
    });
  if (hidden()) armHiddenTimer();
}

// Catching up without live pings: listeners load what they'd have been pinged about, the way they do when a tab
// comes back ("resume", so an open chat stays on screen while it checks)
function startFallback() {
  if (fallbackTimer) return;
  fallbackTimer = setInterval(() => {
    if (hidden() || joined || !channel) return;
    for (const entry of [...entries]) {
      entry.seen = true;
      if (entries.has(entry)) entry.listener({ kind: "connected", after: "resume" });
    }
  }, FALLBACK_MS);
}

function stopFallback() {
  clearInterval(fallbackTimer);
  fallbackTimer = undefined;
}

function close() {
  const old = channel;
  channel = null;
  joined = false;
  stopFallback();
  if (!old) return;
  const done: Promise<unknown> = supabase.removeChannel(old).finally(() => {
    if (leaving === done) leaving = null;
  });
  leaving = done;
}

function armHiddenTimer() {
  clearTimeout(hiddenTimer);
  hiddenTimer = setTimeout(() => {
    hiddenTimer = undefined;
    if (channel && hidden()) {
      paused = true;
      close();
    }
  }, HIDDEN_GRACE_MS);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (hidden()) {
      if (channel) armHiddenTimer();
    } else {
      clearTimeout(hiddenTimer);
      hiddenTimer = undefined;
      open();
    }
  });
}

// Listen to the logged-in person's pings. Every listener in the tab shares the one channel; it opens with the first
// and closes after the last. Returns the function that stops listening.
export function listenLive(userId: string, listener: Listener): () => void {
  if (user !== userId) {
    // Someone else logged in on this tab: never keep listening as the last person
    close();
    paused = false;
    for (const entry of entries) entry.seen = false;
    user = userId;
  }
  // Already joined: whatever loaded before this was listening is current, so no "first" catch-up is needed
  const entry: Entry = { listener, seen: joined && channel !== null };
  entries.add(entry);
  open();
  return () => {
    entries.delete(entry);
    if (entries.size === 0) {
      clearTimeout(hiddenTimer);
      hiddenTimer = undefined;
      paused = false;
      close();
    }
  };
}

// For pings that each ask for something to be loaded again: runs `load` with the ids asked for, one load at a time,
// and once more with any asked for while one was running. So the last load always starts after the last ping, and
// an older answer can't land on top of a newer one.
export function reloadQueue(load: (ids: number[]) => Promise<void>): { ask: (ids: number[]) => void; stop: () => void } {
  const waiting = new Set<number>();
  let running = false;
  let stopped = false;
  async function run() {
    running = true;
    while (!stopped && waiting.size > 0) {
      const ids = [...waiting];
      waiting.clear();
      await load(ids).catch(console.error);
    }
    running = false;
  }
  return {
    ask(ids) {
      if (stopped) return;
      for (const id of ids) waiting.add(id);
      if (!running && waiting.size > 0) void run();
    },
    stop() {
      stopped = true;
      waiting.clear();
    },
  };
}
