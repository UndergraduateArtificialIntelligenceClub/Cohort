import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";

// "Ada is typing…" in an open chat. It goes person to person over a private Realtime Broadcast channel for that
// chat, "chat:<conversation id>", and never through the database: saying it every few seconds as a database write
// would cost one per person typing. Only people who can read the chat may join the channel, and only people who
// can send in it may say they're typing (20261227100000_chat_typing_unread_line.sql). A message on it is only the
// sender's user id and whether they're typing, never what they've written.
//
// The channel is only open while the chat is open and the tab is showing: a hidden tab lets go at once (nobody is
// watching the dots), and joins again when it's back. Everything else live (new messages, reactions) still comes
// over "user:<id>" (lib/live.ts).

// While someone keeps typing, they say so at most this often
const SAY_EVERY_MS = 3000;
// Someone who hasn't said so for this long has stopped (they closed the tab, lost signal, or are just reading)
const FORGET_AFTER_MS = 6500;

// Realtime keeps one channel per name, so opening a chat again straight after closing it waits for the old one
// to finish leaving (lib/live.ts does the same)
const leaving = new Map<string, Promise<unknown>>();

const hidden = () => document.visibilityState === "hidden";

type Typing = {
  // Who is typing now, by user id, oldest first. Never me.
  typing: string[];
  // Call on every keystroke that leaves text in the box; it's throttled here
  onType: () => void;
  // Call when the box is emptied or the message is sent
  onStop: () => void;
};

export function useTyping(conversationId: number, me: string, enabled: boolean): Typing {
  // Each typer and when they stop counting as typing
  const [typers, setTypers] = useState<Map<string, number>>(() => new Map());
  const channel = useRef<RealtimeChannel | null>(null);
  const joined = useRef(false);
  // When I last said I'm typing (0: I haven't since I last stopped)
  const lastSaid = useRef(0);

  const say = useCallback(
    (typing: boolean) => {
      const open = channel.current;
      if (!open || !joined.current) return;
      void open.send({ type: "broadcast", event: "typing", payload: { user: me, typing } }).catch(() => {});
    },
    [me],
  );

  useEffect(() => {
    if (!enabled || !supabaseConfigured) return;
    const topic = `chat:${conversationId}`;
    let active = true;

    function hear(payload: unknown) {
      const { user, typing } = (payload ?? {}) as { user?: unknown; typing?: unknown };
      if (typeof user !== "string" || user === me) return;
      setTypers((current) => {
        const next = new Map(current);
        if (typing === true) next.set(user, Date.now() + FORGET_AFTER_MS);
        else if (!next.delete(user)) return current;
        return next;
      });
    }

    async function join() {
      if (channel.current || hidden()) return;
      const before = leaving.get(topic);
      if (before) await before;
      if (!active || channel.current || hidden()) return;
      const mine = supabase.channel(topic, { config: { private: true, broadcast: { self: false } } });
      channel.current = mine;
      mine
        .on("broadcast", { event: "typing" }, ({ payload }) => {
          if (channel.current === mine) hear(payload);
        })
        .subscribe((status) => {
          if (channel.current === mine) joined.current = status === "SUBSCRIBED";
        });
    }

    function leave() {
      const old = channel.current;
      channel.current = null;
      joined.current = false;
      lastSaid.current = 0;
      setTypers((current) => (current.size ? new Map() : current));
      if (!old) return;
      const done: Promise<unknown> = supabase.removeChannel(old).finally(() => {
        if (leaving.get(topic) === done) leaving.delete(topic);
      });
      leaving.set(topic, done);
    }

    function onVisibility() {
      if (hidden()) leave();
      else void join();
    }

    void join();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
      // Closing the chat mid-sentence: tell the others now rather than leaving the dots up until they time out
      if (lastSaid.current) say(false);
      leave();
    };
  }, [conversationId, me, enabled, say]);

  // Forget typers who went quiet, at the moment the first of them runs out
  useEffect(() => {
    if (typers.size === 0) return;
    const soonest = Math.min(...typers.values());
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setTypers((current) => new Map([...current].filter(([, until]) => until > now)));
    }, Math.max(0, soonest - Date.now()) + 50);
    return () => window.clearTimeout(timer);
  }, [typers]);

  const onType = useCallback(() => {
    const now = Date.now();
    if (now - lastSaid.current < SAY_EVERY_MS) return;
    lastSaid.current = now;
    say(true);
  }, [say]);

  const onStop = useCallback(() => {
    if (!lastSaid.current) return;
    lastSaid.current = 0;
    say(false);
  }, [say]);

  return { typing: [...typers.keys()], onType, onStop };
}

// "Ada is typing", "Ada and Bea are typing", "Ada, Bea and 2 others are typing", from first names
export function typingLine(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others are typing`;
}
