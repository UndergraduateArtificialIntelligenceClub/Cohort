import { inviteUrl, myInviteCode } from "./friends";
import { supabase } from "./supabase";
import { todayISO } from "./planner";
import { APP_NAME } from "./config";

// The invite contest (supabase/migrations/20261230160000_invite_contest.sql): whoever brings the most new people
// to Cohort with their invite link wins the prize. What counts, the ranking and the ties are decided only in the
// database (contest_invites()); this file shows what invite_board() returns. No UI here: pages/Contest.tsx and
// components/ContestBanner.tsx draw it.

// Edmonton days. The contest runs from the start of `start` to the start of `end`, the same window as
// public.invite_contest(); change both together. The tab stays up a week after the end to show the final board.
export const CONTEST = {
  start: "2027-01-04",
  end: "2027-02-04",
  resultsUntil: "2027-02-11",
  // The exact prize the team is giving away. Said on the page, the banner and in the rules.
  prize: "AirPods 5",
};

export type ContestPhase = "before" | "live" | "results" | "over";

export function contestPhase(today = todayISO()): ContestPhase {
  if (today < CONTEST.start) return "before";
  if (today < CONTEST.end) return "live";
  if (today < CONTEST.resultsUntil) return "results";
  return "over";
}

// Is the Contest tab in the nav?
export const contestTabShown = (today = todayISO()) => {
  const phase = contestPhase(today);
  return phase === "live" || phase === "results";
};

export type BoardRow = {
  place: number;
  name: string;
  emoji: string | null;
  color: number | null;
  invites: number;
  me: boolean;
};

export type Board = {
  starts_at: string;
  ends_at: string;
  inviters: number;
  top: BoardRow[];
  me: { place: number | null; invites: number; waiting: number };
};

export async function loadBoard(): Promise<Board> {
  const { data, error } = await supabase.rpc("invite_board");
  if (error) throw new Error(`Couldn't load the leaderboard: ${error.message}`);
  return data as Board;
}

// Made-up standings for looking at the page before January 4, on preview deploys and local dev only (never on
// mycohort.ca, where a made-up board would look real). pages/Contest.tsx labels it as a preview.
export const previewAllowed = () => !/(^|\.)mycohort\.ca$/.test(window.location.hostname);

export function sampleBoard(): Board {
  const names = ["Maya", "Jordan", "Priya", "Liam", "Ava", "Noah", "Zara", "Ethan", "Chloe", "Omar"];
  const emojis = ["🦊", null, "🐼", "⚡", null, "🎧", "🌸", null, "🍵", "🔥"];
  const counts = [14, 11, 9, 7, 6, 6, 4, 3, 3, 2];
  const top = names.map((name, i) => ({
    place: i + 1,
    name,
    emoji: emojis[i],
    color: i % 12,
    invites: counts[i],
    me: i === 3,
  }));
  return {
    starts_at: new Date().toISOString(),
    ends_at: new Date(Date.now() + 12 * 86400000 + 5 * 3600000).toISOString(),
    inviters: 37,
    top,
    me: { place: 4, invites: 7, waiting: 2 },
  };
}

// The line that makes the next invite feel worth it: how far to the next place up, or how far ahead I am
export function nextStep(board: Board): string {
  const { me, top } = board;
  if (!me.place || me.invites === 0) {
    const last = top[top.length - 1];
    return top.length < 10 || !last
      ? "Your first friend puts you on the leaderboard."
      : `${last.invites} ${last.invites === 1 ? "friend gets" : "friends get"} you into the top 10.`;
  }
  if (me.place === 1) {
    const second = top[1];
    const lead = second ? me.invites - second.invites : me.invites;
    return lead === 0 ? "You're tied for first. One more takes the lead." : `You're in first, ${lead} ahead. Keep going.`;
  }
  const ahead = top.find((r) => r.place === me.place! - 1);
  // Outside the top 10 the person just ahead isn't on the board: aim for 10th instead
  const target = ahead ?? top[top.length - 1];
  if (!target) return "Keep inviting to climb the board.";
  const need = target.invites - me.invites + 1;
  const who = ahead ? `pass ${target.name} for #${target.place}` : "get into the top 10";
  return `${need} more ${need === 1 ? "friend" : "friends"} to ${who}.`;
}

// "12d 5h left", for the banner
export function timeLeft(endsAt: string, now = Date.now()): string {
  const ms = Math.max(0, new Date(endsAt).getTime() - now);
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  if (days >= 1) return `${days}d ${hours}h left`;
  const minutes = Math.floor((ms % 3600000) / 60000);
  return `${hours}h ${minutes}m left`;
}

// Share my invite link, with a line that says why to join. Returns "shared", "copied" or "cancelled".
export async function shareInvite(): Promise<"shared" | "copied" | "cancelled"> {
  const url = inviteUrl(await myInviteCode());
  const text = `I keep every deadline for my courses on ${APP_NAME}, and it finds you study buddies in your classes. Join me:`;
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: APP_NAME, text, url });
      return "shared";
    } catch (e) {
      // Closing the share sheet isn't an error
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  await navigator.clipboard.writeText(`${text} ${url}`);
  return "copied";
}

export async function copyInvite(): Promise<void> {
  await navigator.clipboard.writeText(inviteUrl(await myInviteCode()));
}
