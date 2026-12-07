import { fromRow, type AvatarLook } from "./avatar";
import { supabase } from "./supabase";

// Friends: people you connect with through an invite link or QR code, outside any course. A friend chat is a
// pair chat with no course (course === null), so it uses everything study buddy chats already have.
// Database rules: supabase/migrations/20261211100000_friends.sql. The Friends section on the Study buddy page
// also holds chats from courses that are over.

// Keep in sync with public.max_friends() in 20261211100000_friends.sql. The database enforces it.
export const MAX_FRIENDS = 50;

// Same alphabet as public.new_friend_code(): no 0/O or 1/I
const CODE = /^[2-9A-HJ-NP-Z]{10}$/;
// Sites whose invite links a scanned QR code may come from. Only the code is used, so a scan never opens
// another site, but a code from somewhere else is most likely not ours.
const HOSTS = ["mycohort.ca", "www.mycohort.ca", "cohort-uais.vercel.app"];

export function isFriendChat(chat: { kind: string; course: string | null }): boolean {
  return chat.kind === "pair" && chat.course === null;
}

// The page an invite opens (pages/Invite.tsx). Built on this site's own address, so it works on
// mycohort.ca and on a local copy.
export function inviteUrl(code: string): string {
  return `${window.location.origin}/i/${code}`;
}

// The code in a scanned QR code or pasted text: one of our invite links, or a bare code. Null for anything
// else (a menu, a Wi-Fi code, another site's link).
export function inviteCodeFrom(text: string): string | null {
  const trimmed = text.trim();
  if (CODE.test(trimmed.toUpperCase())) return trimmed.toUpperCase();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin && !HOSTS.includes(url.hostname)) return null;
  const code = url.pathname.match(/^\/i\/([^/]+)\/?$/)?.[1]?.toUpperCase();
  return code && CODE.test(code) ? code : null;
}

// My invite code, made the first time. makeNew replaces it, and the old link stops working.
export async function myInviteCode(makeNew = false): Promise<string> {
  const { data, error } = await supabase.rpc("my_friend_link", { p_new: makeNew });
  if (error) throw new Error(`Couldn't load your invite link: ${error.message}`);
  return data as string;
}

// What opening a link would do for me:
// ok: Connect adds them. already: we have a chat (conversation_id). mine: my own link.
// you_full / they_full: one of us has MAX_FRIENDS. gone: turned off, or it can't be used (never says why).
export type InviteStatus = "ok" | "already" | "mine" | "you_full" | "they_full" | "gone";

export type InvitePreview = {
  status: InviteStatus;
  // Only when status isn't "gone" or "mine"
  name: string | null;
  look: AvatarLook;
  conversationId: number | null;
};

type PreviewRow = {
  status: InviteStatus;
  first_name: string | null;
  emoji: string | null;
  color: number | null;
  photo: string | null;
  conversation_id: number | null;
};

export async function previewInvite(code: string): Promise<InvitePreview> {
  const { data, error } = await supabase.rpc("friend_link_preview", { p_code: code });
  if (error) throw new Error(`Couldn't open this invite: ${error.message}`);
  const row = (data as PreviewRow[] | null)?.[0];
  if (!row) return { status: "gone", name: null, look: fromRow(null), conversationId: null };
  return {
    status: row.status,
    name: row.first_name,
    look: fromRow({ avatar_emoji: row.emoji, avatar_color: row.color, avatar_photo: row.photo }),
    conversationId: row.conversation_id,
  };
}

// Connect: returns the friend chat's conversation id (or the chat we already have). Fails with a readable
// message when the link can't be used.
export async function acceptInvite(code: string): Promise<number> {
  const { data, error } = await supabase.rpc("accept_friend_link", { p_code: code });
  if (error) throw new Error(error.message);
  return data as number;
}

// "Add as friend" in a course study buddy chat (20261214110000_befriend_study_buddy.sql). Both people ask, then the
// same chat becomes a friend chat (course null) and moves to Friends. By match id: "sent" when I asked and I'm
// waiting, "received" when they asked me.
export type FriendRequests = Record<number, "sent" | "received">;

export async function loadFriendRequests(): Promise<FriendRequests> {
  const { data, error } = await supabase.rpc("my_study_friend_requests");
  if (error) throw new Error(`Couldn't load friend requests: ${error.message}`);
  const requests: FriendRequests = {};
  for (const row of (data as { match_id: number; from_me: boolean }[] | null) ?? []) {
    // Both asked can't last (the second ask makes them friends), but "received" is the one to act on
    if (requests[row.match_id] !== "received") requests[row.match_id] = row.from_me ? "sent" : "received";
  }
  return requests;
}

// asked: waiting for them. friends: this chat is a friend chat now. already: we're friends in another chat,
// conversationId is that one.
export type BefriendResult = { status: "asked" | "friends" | "already"; conversationId: number | null };

export async function befriendBuddy(matchId: number): Promise<BefriendResult> {
  const { data, error } = await supabase.rpc("befriend_study_buddy", { p_match_id: matchId });
  if (error) throw new Error(error.message);
  const row = (data as { status: BefriendResult["status"]; conversation_id: number | null }[] | null)?.[0];
  if (!row) throw new Error("Couldn't add your buddy as a friend. Please try again.");
  return { status: row.status, conversationId: row.conversation_id };
}

export async function cancelFriendRequest(matchId: number): Promise<void> {
  const { error } = await supabase.rpc("cancel_study_friend_request", { p_match_id: matchId });
  if (error) throw new Error(error.message);
}
