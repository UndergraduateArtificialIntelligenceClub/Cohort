import { supabase } from "./supabase";
import type { ChatMessage } from "./chatMessages";
import { normalizeCourse } from "./courses";

// The messages in a chat (loading, sending, replies) are in lib/chatMessages.ts.

export type StudyMatch = {
  id: number;
  course: string | null; // normalized, e.g. "CMPUT 174"; null for a friend (lib/friends.ts)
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
  last_body: string | null; // cut to 140 characters. Check last_at first: it's null when nobody has written yet
  last_from_me: boolean | null;
  last_at: string | null;
  unread: boolean;
};

export type ChatKey = number;

type ConversationSummary = {
  conversation_id: ChatKey;
  // null for a friend chat (lib/friends.ts); groups always have one
  course: string | null;
  label: string;
  created_at: string;
  opened_at: string | null;
  can_manage: boolean;
  can_send: boolean;
  member_count: number;
  last_body: string | null;
  last_from_me: boolean | null;
  last_at: string | null;
  last_message_id: number | null;
  last_position: number | null;
  unread: boolean;
};

export type StudyConversation = ConversationSummary & (
  | { kind: "pair"; match_id: number; owner_id: null }
  | { kind: "group"; match_id: null; owner_id: string; course: string }
);

export type StudyGroupBuddy = {
  user_id: string;
  first_name: string;
};

export type StudyGroupMember = StudyGroupBuddy & {
  joined_at: string;
};

export type StudyGroupJoinMarker = {
  membership_id: number;
  first_name: string;
  is_me: boolean;
  after_position: number;
};

export type StudyGroupInvite = {
  invite_id: number;
  conversation_id: ChatKey;
  course: string;
  label: string;
  inviter_name: string;
  expires_at: string;
};

export type StudyGroupInviteStatus = "pending" | "accepted" | "declined" | "revoked" | "expired" | "ineligible";

export type StudyGroupReservation = {
  invite_id: number;
  invitee_id: string;
  first_name: string;
  status: StudyGroupInviteStatus;
  expires_at: string;
};

export type StudyGroupDetails = {
  conversation_id: ChatKey;
  course: string;
  label: string;
  title: string | null;
  owner_id: string;
  opened_at: string | null;
  can_manage: boolean;
  can_send: boolean;
  members: StudyGroupMember[];
  join_markers?: StudyGroupJoinMarker[];
  invites: StudyGroupReservation[];
  available_seats: number;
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
// Owner included. public.study_group_seats() in 20261206110000_study_group_lifecycle.sql must match.
export const MAX_GROUP_MEMBERS = 6;
export const MAX_GROUP_TITLE = 80;
export const MAX_REPORT = 1000;
// Shown for messages from someone who has left a group, since a group only lists its current members (#60)
export const FORMER_MEMBER = "Former member";

const MATCH_COLUMNS = "id, course, user_a, user_b, user_a_name, user_b_name, ended_at, created_at";

// A link to the Study buddy page that scrolls to one course and outlines it, so "Find a study buddy in
// CMPUT 174" lands on CMPUT 174. It doesn't start a search: that stays a button the person presses.
export function buddyLink(course: string): string {
  return `/classmates?course=${encodeURIComponent(normalizeCourse(course))}`;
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

// Wrapped counts pair matches in a term.
export async function loadChats(): Promise<StudyChat[]> {
  const { data, error } = await supabase.rpc("my_study_chats");
  if (error) throw new Error(`Couldn't load your study buddies: ${error.message}`);
  return (data as StudyChat[] | null) ?? [];
}

// The last list loaded, so opening a chat right after the list was shown can check "is this chat still mine?"
// without loading the whole list again (my_study_conversations works out every preview and unread count, so it's
// the slowest thing a chat waits on). The database still decides who reads what; this only saves a round trip.
let lastList: { at: number; chats: StudyConversation[] } | null = null;

export async function loadConversations(): Promise<StudyConversation[]> {
  const { data, error } = await supabase.rpc("my_study_conversations");
  if (error) throw new Error(`Couldn't load your chats: ${error.message}`);
  const chats = (data as StudyConversation[] | null) ?? [];
  lastList = { at: Date.now(), chats };
  return chats;
}

// The list loaded in the last maxAgeMs if there is one, otherwise a fresh one
export function loadConversationsRecent(maxAgeMs: number): Promise<StudyConversation[]> {
  if (lastList && Date.now() - lastList.at < maxAgeMs) return Promise.resolve(lastList.chats);
  return loadConversations();
}

export function resolveStudyConversation(
  chats: StudyConversation[],
  conversationParam: string | null,
  legacyMatchParam: string | null,
): StudyConversation | undefined {
  if (conversationParam !== null) {
    return chats.find((chat) => String(chat.conversation_id) === conversationParam);
  }
  return chats.find((chat) => chat.kind === "pair" && String(chat.match_id) === legacyMatchParam);
}

export async function loadPairMatches(): Promise<StudyMatch[]> {
  const { data, error } = await supabase
    .from("study_matches")
    .select(MATCH_COLUMNS)
    .is("ended_at", null);
  if (error) throw new Error(`Couldn't load your study buddies: ${error.message}`);
  return data;
}

// An ended pair chat drops out of my_study_conversations, so the inbox remembers which pair chats this
// browser last showed. One that's gone the next time is announced, even if it ended while that chat
// wasn't open or the app was closed. Only match ids are kept, never names or messages.
const SEEN_PAIRS_KEY = "cohort:study-buddy:pairs:";
// Used when storage is blocked: the inbox still notices a chat ending while the app stays open
const seenPairsInMemory = new Map<string, number[]>();

// Remembers the pair chats in this inbox and returns the match ids of ones that were there last time
// and aren't now. Nothing comes back the first time a browser shows the inbox.
export function takeVanishedPairs(userId: string, chats: StudyConversation[]): number[] {
  const key = SEEN_PAIRS_KEY + userId;
  const current = chats.flatMap((chat) => (chat.kind === "pair" ? [chat.match_id] : []));
  let before = seenPairsInMemory.get(key);
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(saved)) before = saved.filter((id): id is number => typeof id === "number");
    localStorage.setItem(key, JSON.stringify(current));
  } catch {
    // Storage blocked: this visit's memory is enough
  }
  seenPairsInMemory.set(key, current);
  return (before ?? []).filter((id) => !current.includes(id));
}

// Of these matches, the ones that really ended. A chat that left the inbox for any other reason
// (the classmate deleted their account) returns nothing, so the page doesn't claim it ended.
export async function loadEndedMatches(ids: number[]): Promise<StudyMatch[]> {
  const { data, error } = await supabase
    .from("study_matches")
    .select(MATCH_COLUMNS)
    .in("id", ids)
    .not("ended_at", "is", null);
  if (error) throw new Error(`Couldn't load your study buddies: ${error.message}`);
  return data;
}

// The same words an open chat shows when it ends (StudyChatThread), for one or several chats.
// It never says who ended it or whether it was an unmatch, a block or a report.
export function endedNotice(ended: StudyMatch[], me: string): string {
  const chats = new Intl.ListFormat("en", { type: "conjunction" })
    .format(ended.map((match) => match.course ? `${partnerName(match, me)} in ${match.course}` : partnerName(match, me)));
  return ended.length === 1 ? `Your chat with ${chats} has ended.` : `Your chats with ${chats} have ended.`;
}

export async function loadEligibleGroupBuddies(course: string, conversationId?: ChatKey): Promise<StudyGroupBuddy[]> {
  const { data, error } = await supabase.rpc("eligible_study_group_buddies", {
    p_course: course,
    p_conversation_id: conversationId ?? null,
  });
  if (error) throw new Error(`Couldn't load eligible study buddies: ${error.message}`);
  return (data as StudyGroupBuddy[] | null) ?? [];
}

export async function loadGroupInvites(): Promise<StudyGroupInvite[]> {
  const { data, error } = await supabase.rpc("my_study_group_invites");
  if (error) throw new Error(`Couldn't load your group invitations: ${error.message}`);
  return (data as StudyGroupInvite[] | null) ?? [];
}

export async function createStudyGroup(
  course: string,
  title: string | null,
  inviteeIds: string[],
  requestId: string,
): Promise<ChatKey> {
  const { data, error } = await supabase.rpc("create_study_group", {
    p_course: course,
    p_title: title,
    p_invitee_ids: inviteeIds,
    p_request_id: requestId,
  });
  if (error) throw new Error(`Couldn't create the group chat: ${error.message}`);
  return data as ChatKey;
}

export async function respondToGroupInvite(
  inviteId: number,
  accept: boolean,
): Promise<Exclude<StudyGroupInviteStatus, "pending">> {
  const { data, error } = await supabase.rpc("respond_to_study_group_invite", {
    p_invite_id: inviteId,
    p_accept: accept,
  });
  if (error) throw new Error(`Couldn't respond to the invitation: ${error.message}`);
  return data as Exclude<StudyGroupInviteStatus, "pending">;
}

export async function loadGroupDetails(conversationId: ChatKey): Promise<StudyGroupDetails | null> {
  const { data, error } = await supabase.rpc("study_group_details", { p_conversation_id: conversationId });
  if (error) throw new Error(`Couldn't load group details: ${error.message}`);
  return data as StudyGroupDetails | null;
}

export async function inviteGroupMember(conversationId: ChatKey, inviteeId: string): Promise<number> {
  const { data, error } = await supabase.rpc("invite_study_group_member", {
    p_conversation_id: conversationId,
    p_invitee_id: inviteeId,
  });
  if (error) throw new Error(`Couldn't send the invitation: ${error.message}`);
  return data as number;
}

export async function renameStudyGroup(conversationId: ChatKey, title: string | null): Promise<string> {
  const { data, error } = await supabase.rpc("rename_study_group", {
    p_conversation_id: conversationId,
    p_title: title,
  });
  if (error) throw new Error(`Couldn't rename the group chat: ${error.message}`);
  return data as string;
}

export async function revokeGroupInvite(inviteId: number): Promise<Exclude<StudyGroupInviteStatus, "pending">> {
  const { data, error } = await supabase.rpc("revoke_study_group_invite", { p_invite_id: inviteId });
  if (error) throw new Error(`Couldn't revoke the invitation: ${error.message}`);
  return data as Exclude<StudyGroupInviteStatus, "pending">;
}

export async function leaveStudyGroup(conversationId: ChatKey): Promise<boolean> {
  const { data, error } = await supabase.rpc("leave_study_group", { p_conversation_id: conversationId });
  if (error) throw new Error(`Couldn't leave the group chat: ${error.message}`);
  return data as boolean;
}

export async function reportGroupMessage(
  conversationId: ChatKey,
  messageId: number,
  reason: string,
  blockSender: boolean,
): Promise<void> {
  const text = reason.trim();
  if (!text) throw new Error("Say what happened first.");
  const { error } = await supabase.rpc("report_study_group_message", {
    p_conversation_id: conversationId,
    p_message_id: messageId,
    p_reason: text.slice(0, MAX_REPORT),
    p_block: blockSender,
  });
  if (error) throw new Error(`Couldn't send the report: ${error.message}`);
}

export async function blockGroupMember(conversationId: ChatKey, userId: string): Promise<void> {
  const { error } = await supabase.rpc("block_study_group_member", {
    p_conversation_id: conversationId,
    p_user_id: userId,
  });
  if (error) throw new Error(`Couldn't block: ${error.message}`);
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

export async function markRead(conversationId: ChatKey, messageId: number | null): Promise<void> {
  const { error } = await supabase.rpc("mark_study_conversation_read", {
    p_conversation_id: conversationId,
    p_message_id: messageId,
  });
  if (error) throw new Error(error.message);
}

// The chats I pinned to the top of my list (20261214100000_chat_pins.sql). Only my own pins; nobody else sees them.
// May name chats I've left since, so only ones in the inbox are shown.
export async function loadPins(): Promise<Set<ChatKey>> {
  const { data, error } = await supabase.from("study_chat_pins").select("conversation_id");
  if (error) throw new Error(`Couldn't load your pinned chats: ${error.message}`);
  return new Set((data as { conversation_id: number }[]).map((row) => row.conversation_id));
}

export async function setPinned(conversationId: ChatKey, pinned: boolean): Promise<void> {
  const { error } = await supabase.rpc("pin_study_conversation", { p_conversation_id: conversationId, p_pinned: pinned });
  if (error) throw new Error(error.message);
}

// Active chats with a new match or a message I haven't seen
export async function unreadCount(): Promise<number> {
  const { data, error } = await supabase.rpc("study_buddy_unread_count");
  if (error) throw new Error(error.message);
  return (data as number | null) ?? 0;
}

let subscriptionNumber = 0;

type InboxRefreshReason = "message" | "state" | "subscribed";

// Every subscription gets its own topic because the preceding channel may still be unsubscribing.
export function subscribeStudyInbox(
  topic: string,
  userId: string,
  onRefresh: (reason: InboxRefreshReason) => void,
): () => void {
  let active = true;
  const refresh = (reason: InboxRefreshReason) => {
    if (active) onRefresh(reason);
  };
  const stateFilter = { schema: "public", table: "study_conversation_refresh", filter: `user_id=eq.${userId}` };
  const channel = supabase
    .channel(`${topic}-${++subscriptionNumber}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "study_matches" }, () => refresh("state"))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "study_messages" }, () => refresh("message"))
    // An edit or delete can change a chat's preview ("Message deleted")
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "study_messages" }, () => refresh("message"))
    .on("postgres_changes", { ...stateFilter, event: "INSERT" }, () => refresh("state"))
    .on("postgres_changes", { ...stateFilter, event: "UPDATE" }, () => refresh("state"))
    .subscribe((status) => {
      if (status === "SUBSCRIBED") refresh("subscribed");
    });
  return () => {
    active = false;
    void supabase.removeChannel(channel);
  };
}

// onChange: a message was edited or deleted (20261212100000_chat_edit_delete.sql). Supabase only sends it to people
// who can read the message, and the new row has nothing left of what was deleted.
export function subscribeStudyMessages(
  conversationId: ChatKey,
  onMessage: (message: ChatMessage) => void,
  onChange: (message: ChatMessage) => void,
  onSubscribed: () => void,
): () => void {
  let active = true;
  const filter = `conversation_id=eq.${conversationId}`;
  const channel = supabase
    .channel(`study-chat-${conversationId}-${++subscriptionNumber}`)
    .on<ChatMessage>("postgres_changes", { event: "INSERT", schema: "public", table: "study_messages", filter }, ({ new: message }) => {
      if (active) onMessage(message);
    })
    .on<ChatMessage>("postgres_changes", { event: "UPDATE", schema: "public", table: "study_messages", filter }, ({ new: message }) => {
      if (active) onChange(message);
    })
    .subscribe((status) => {
      if (active && status === "SUBSCRIBED") onSubscribed();
    });
  return () => {
    active = false;
    void supabase.removeChannel(channel);
  };
}
