import { oneLine } from "./messageText";
import { supabase } from "./supabase";
import type { ChatKey } from "./studyBuddy";
import { refreshQuestsReady } from "./coins";

// Messages in a study buddy chat, pair or group: loading, sending, editing, deleting, replies, reactions, GIFs and
// files.
// No UI here; components/StudyChatThread.tsx and ChatThread.tsx call these. The rules are in the
// supabase/migrations/*_chat_*.sql files, one per feature.
//
// A chat is named by its conversation id (ChatKey, #137), and the database's read policy on study_messages decides
// which messages someone can see, so nothing here depends on whether it's a pair chat or a group.

// Reactions can be any emoji; the database refuses text (is_emoji in the migration). Six are one tap away, like
// Instagram's, and anyone can change theirs under Customize (quick_reactions). These are the six until they do.
export const DEFAULT_REACTIONS = ["❤️", "😂", "🥀", "😭", "💀", "🙏"];
export type Reaction = string;

// My six, or the defaults if I've never changed them
// Kept for the session once loaded, so each chat that opens doesn't ask again. Per login: a new login starts over.
let quickCache: { user: string | undefined; emojis: Promise<string[]> } | null = null;
let topCache: { user: string | undefined; key: string; top: Promise<string[]> } | null = null;

async function myId(): Promise<string | undefined> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id;
}

export async function loadQuickReactions(): Promise<string[]> {
  const user = await myId();
  if (quickCache?.user !== user || !quickCache) {
    const emojis = (async () => {
      const { data, error } = await supabase.from("quick_reactions").select("emojis").maybeSingle();
      if (error) throw new Error(`Couldn't load your reactions: ${error.message}`);
      return (data?.emojis as string[] | undefined) ?? DEFAULT_REACTIONS;
    })();
    quickCache = { user, emojis };
    // A failed load isn't kept, so the next chat tries again
    emojis.catch(() => {
      if (quickCache?.emojis === emojis) quickCache = null;
    });
  }
  return quickCache.emojis;
}

export async function saveQuickReactions(emojis: string[]): Promise<void> {
  const { error } = await supabase.from("quick_reactions").upsert({ emojis }, { onConflict: "user_id" });
  if (error) throw new Error(`Couldn't save your reactions: ${error.message}`);
  quickCache = { user: await myId(), emojis: Promise.resolve(emojis) };
  topCache = null;
}

export type ChatMessage = {
  id: number;
  conversation_id: ChatKey;
  match_id: number | null;
  position: number;
  sender: string;
  body: string | null; // null for a GIF, a file sent without a caption, or a deleted message
  created_at: string;
  reply_to: number | null;
  // Only on messages forwarded before forwarding was taken out; nothing new is marked forwarded
  forwarded: boolean;
  edited_at: string | null;
  // Deleted for everyone: the row stays, with no text, GIF or file, so the chat shows "Message deleted"
  deleted_at: string | null;
  gif_id: string | null;
  file_path: string | null;
  file_name: string | null;
  file_size: number | null; // bytes, read from storage by the database
  file_type: string | null; // MIME type, from storage
  // Cards (supabase/migrations/20261216120000_chat_cards.sql): a sticker, a shared deadline or a study session.
  // For these, body is a plain line the database writes ("Sticker", "📅 CMPUT 174 · Lab 4 · Thu, Dec 10"), used by
  // previews and reports; the chat draws the card instead. Missing before that migration has run.
  content_kind?: "sticker" | "deadline" | "session" | null;
  sticker_id?: string | null; // null once its maker deleted their account
  deadline_card?: DeadlineCard | null;
  session_id?: number | null;
};

// A copy of a deadline shared in a chat (the sender's, at the time they sent it)
export type DeadlineCard = {
  course: string | null;
  title: string;
  date: string; // "YYYY-MM-DD"
  time: string | null; // "HH:MM"
  category: string;
  weight: number | null;
};

// One person's reaction: an emoji or one of their stickers. Both null once they've taken it back (the row stays,
// see the migration).
export type MessageReaction = {
  message_id: number;
  user_id: string;
  emoji: Reaction | null;
  sticker_id?: string | null;
  // Where a sticker is stuck on the message (StickerPlace), or null for a sticker shown as a chip under it
  sticker_x?: number | null;
  sticker_y?: number | null;
  sticker_size?: number | null;
  sticker_turn?: number | null;
};

// A sticker stuck on a message, like iMessage (20261226100000_stuck_stickers.sql): its center as a share of the
// message's width and height, how big it is, and how far it's turned in degrees. The limits are the database's.
export type StickerPlace = { x: number; y: number; size: number; turn: number };
export const PLACE_LIMITS = { size: [0.6, 1.6], turn: [-45, 45] } as const;

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

export function fitPlace(place: StickerPlace): StickerPlace {
  return {
    x: clamp(place.x, [0, 1]),
    y: clamp(place.y, [0, 1]),
    size: clamp(place.size, PLACE_LIMITS.size),
    turn: clamp(place.turn, PLACE_LIMITS.turn),
  };
}

export function placeOf(r: MessageReaction): StickerPlace | null {
  if (!r.sticker_id || r.sticker_x == null || r.sticker_y == null || r.sticker_size == null || r.sticker_turn == null) {
    return null;
  }
  return { x: r.sticker_x, y: r.sticker_y, size: r.sticker_size, turn: r.sticker_turn };
}

// The database's limit (study_messages_body_check). Higher than before so pasted code fits.
export const MAX_MESSAGE = 4000;
// The chat-files bucket's limit
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
// How many messages a catch-up load fetches (new ones after a dropped connection, edits and deletes since)
export const MAX_LOADED_MESSAGES = 500;
// How many open a chat, and how many more each scroll to the top (or "Show older messages") adds. Was 500 at once,
// which made a long chat slow to open: every one of them, and their reactions, loaded and drawn before the first.
export const PAGE_MESSAGES = 60;
const FILE_BUCKET = "chat-files";
// Long enough to read or download a file after opening the chat; signed again after that
const LINK_SECONDS = 60 * 60;

const BASE_COLUMNS =
  "id, conversation_id, match_id, position, sender, body, created_at, reply_to, forwarded, edited_at, deleted_at, gif_id, file_path, file_name, file_size, file_type";
const CARD_COLUMNS = ", content_kind, sticker_id, deadline_card, session_id";
// With the card columns, until the database says it doesn't have them yet (the chat cards migration hasn't run, as on
// a preview deploy ahead of it): then without, so chats keep working and cards show as their plain line.
let MESSAGE_COLUMNS = BASE_COLUMNS + CARD_COLUMNS;
const PLACE_COLUMNS = ", sticker_x, sticker_y, sticker_size, sticker_turn";
let REACTION_COLUMNS = "message_id, user_id, emoji, sticker_id" + PLACE_COLUMNS;
let cardsMissing = false;
// Before 20261226100000_stuck_stickers.sql has run: sticker reactions are chips only
let placesMissing = false;

function noPlaceColumns(error: { code?: string } | null): boolean {
  if (error?.code !== "42703" || placesMissing || cardsMissing) return false;
  placesMissing = true;
  REACTION_COLUMNS = REACTION_COLUMNS.replace(PLACE_COLUMNS, "");
  return true;
}

// Whether stickers can be stuck on messages here (both migrations have run)
export const stickingAvailable = () => !cardsMissing && !placesMissing;

// Postgres's "undefined column"
function noCardColumns(error: { code?: string } | null): boolean {
  if (error?.code !== "42703" || cardsMissing) return false;
  cardsMissing = true;
  MESSAGE_COLUMNS = BASE_COLUMNS;
  REACTION_COLUMNS = "message_id, user_id, emoji";
  return true;
}

// Whether this database has stickers and cards (the chat cards migration has run)
export const cardsAvailable = () => !cardsMissing;

// What a message would send. Exactly one of body, gif_id or file is needed; a file can have a body as its caption.
export type Draft = {
  body?: string;
  gif_id?: string;
  file?: { path: string; name: string };
  sticker_id?: string;
  deadline_card?: DeadlineCard;
  reply_to?: number | null;
};

// A message I sent that the chat hasn't loaded yet, shown straight away at the bottom, faded, until the real one
// arrives (components/StudyChatThread.tsx). failed: why it didn't send, with Retry and Remove under it.
// sentId: saved, waiting for the chat's next load to bring it in.
export type PendingMessage = { key: number; draft: Draft; failed?: string; sentId?: number };

// The newest messages after `after` (or in the whole chat), or with `before`, the ones just older than it.
// truncated: there are older messages than the ones returned.
export async function loadMessages(
  chat: ChatKey,
  { after, before }: { after?: number; before?: number } = {},
): Promise<{ messages: ChatMessage[]; truncated: boolean }> {
  const history = supabase
    .from("study_messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", chat);
  if (after !== undefined) history.gt("position", after);
  if (before !== undefined) history.lt("position", before);
  // Catching up after `after` takes a bigger page, so a short time offline doesn't leave a gap to start over from
  const size = after !== undefined ? MAX_LOADED_MESSAGES : PAGE_MESSAGES;
  const { data, error } = await history
    .order("position", { ascending: false })
    .limit(size + 1);
  if (noCardColumns(error)) return loadMessages(chat, { after, before });
  if (error) throw new Error(`Couldn't load messages: ${error.message}`);
  const rows = data as unknown as ChatMessage[];
  return {
    messages: rows.slice(0, size).reverse(),
    truncated: rows.length > size,
  };
}

function draftRow(chat: ChatKey, draft: Draft) {
  const text = draft.body?.trim();
  return {
    conversation_id: chat,
    body: text ? text.slice(0, MAX_MESSAGE) : null,
    gif_id: draft.gif_id ?? null,
    file_path: draft.file?.path ?? null,
    file_name: draft.file?.name ?? null,
    reply_to: draft.reply_to ?? null,
    // Only sent when used, so plain messages still work before the chat cards migration has run
    ...(draft.sticker_id ? { sticker_id: draft.sticker_id, content_kind: "sticker" } : {}),
    ...(draft.deadline_card ? { deadline_card: draft.deadline_card, content_kind: "deadline" } : {}),
  };
}

// The sender is filled in by the database from the login, so it can't be faked
export async function sendMessage(chat: ChatKey, draft: Draft): Promise<ChatMessage> {
  if (!draft.body?.trim() && !draft.gif_id && !draft.file && !draft.sticker_id && !draft.deadline_card) {
    throw new Error("Type a message first.");
  }
  const { data, error } = await supabase
    .from("study_messages")
    .insert(draftRow(chat, draft))
    .select(MESSAGE_COLUMNS)
    .single();
  if (noCardColumns(error)) return sendMessage(chat, draft);
  if (error) throw new Error(`Couldn't send: ${error.message}`);
  // A sticker or a shared deadline may finish a quest: update the Locker's dot
  if (draft.sticker_id || draft.deadline_card) refreshQuestsReady();
  return data as unknown as ChatMessage;
}

// Change the text of one of my messages, or a file's caption. The database marks it edited, and refuses it once the
// chat can't take messages (20261212100000_chat_edit_delete.sql). A file's caption can be taken off; a text
// message can't be emptied, only deleted.
export async function editMessage(message: ChatMessage, body: string): Promise<ChatMessage> {
  const text = body.trim().slice(0, MAX_MESSAGE);
  if (!text && !message.file_path) throw new Error("A message can't be empty. Delete it instead.");
  return changeMessage(message.id, { body: text || null }, "Couldn't save your edit");
}

// Delete one of my messages for everyone. The database clears its text, GIF or file and keeps the row, so the
// chat shows "Message deleted" where it was.
export async function deleteMessage(message: ChatMessage): Promise<ChatMessage> {
  return changeMessage(message.id, { deleted_at: new Date().toISOString() }, "Couldn't delete it");
}

async function changeMessage(id: number, change: { body?: string | null; deleted_at?: string }, failure: string) {
  const { data, error } = await supabase.from("study_messages").update(change).eq("id", id).select(MESSAGE_COLUMNS);
  if (noCardColumns(error)) return changeMessage(id, change, failure);
  if (error) throw new Error(`${failure}: ${error.message}`);
  // The update policy found nothing: not my message, or the chat has ended or I've left the group
  const row = (data as unknown as ChatMessage[])[0];
  if (!row) throw new Error(`${failure}. This chat can't take changes anymore.`);
  return row;
}

// Edits and deletes a dropped connection may have missed: every changed message from `from` on, to put over
// the copies already shown
export async function loadChangedMessages(chat: ChatKey, from: number): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from("study_messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", chat)
    .gte("position", from)
    .or("edited_at.not.is.null,deleted_at.not.is.null")
    .limit(MAX_LOADED_MESSAGES);
  if (noCardColumns(error)) return loadChangedMessages(chat, from);
  if (error) throw new Error(`Couldn't load messages: ${error.message}`);
  return data as unknown as ChatMessage[];
}

// These messages as they are now, for a live "edited or deleted" ping (lib/live.ts). Only ones I can still read
// come back.
export async function loadMessagesById(chat: ChatKey, ids: number[]): Promise<ChatMessage[]> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from("study_messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", chat)
    .in("id", ids);
  if (noCardColumns(error)) return loadMessagesById(chat, ids);
  if (error) throw new Error(`Couldn't load messages: ${error.message}`);
  return data as unknown as ChatMessage[];
}

// The GIFs I've sent, most recently used first, for the top of the GIF picker. Read from my own messages, so
// it follows me across devices without storing anything new.
const RECENT_GIFS = 12;

export async function recentGifIds(): Promise<string[]> {
  const { data: session } = await supabase.auth.getSession();
  const me = session.session?.user.id;
  if (!me) return [];
  const { data, error } = await supabase
    .from("study_messages")
    .select("gif_id, created_at")
    .eq("sender", me)
    .not("gif_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`Couldn't load your recent GIFs: ${error.message}`);
  return [...new Set((data as { gif_id: string }[]).map((m) => m.gif_id))].slice(0, RECENT_GIFS);
}

// Reactions on these messages, from everyone in the chat. Taken-back ones (emoji null) are included, since
// react() needs to know whether I already have a row.
export async function loadReactions(messageIds: number[]): Promise<MessageReaction[]> {
  if (messageIds.length === 0) return [];
  const { data, error } = await supabase
    .from("study_message_reactions")
    .select(REACTION_COLUMNS)
    .in("message_id", messageIds);
  if (noPlaceColumns(error)) return loadReactions(messageIds);
  if (noCardColumns(error)) return loadReactions(messageIds);
  if (error) throw new Error(`Couldn't load reactions: ${error.message}`);
  return data as unknown as MessageReaction[];
}

// The reactions I use most, most used first, for the message toolbar: counted from my own reactions (one per message,
// so it's how many messages I've reacted to with each). Topped up from `fallback` (my quick six) until there are
// `count`, so someone who has never reacted still gets three.
// Counted once a session (it reads up to 1000 rows), not every time a chat opens.
export async function topReactions(fallback: string[], count = 3): Promise<string[]> {
  const user = await myId();
  const key = `${fallback.join("")}:${count}`;
  if (topCache && topCache.user === user && topCache.key === key) return topCache.top;
  const top = countTopReactions(user, fallback, count);
  topCache = { user, key, top };
  top.catch(() => {
    if (topCache?.top === top) topCache = null;
  });
  return top;
}

async function countTopReactions(me: string | undefined, fallback: string[], count: number): Promise<string[]> {
  const used: Map<string, number> = new Map();
  if (me) {
    const { data, error } = await supabase
      .from("study_message_reactions")
      .select("emoji")
      .eq("user_id", me)
      .not("emoji", "is", null)
      .limit(1000);
    if (error) throw new Error(`Couldn't load your reactions: ${error.message}`);
    for (const { emoji } of data as { emoji: string }[]) used.set(emoji, (used.get(emoji) ?? 0) + 1);
  }
  const top = [...used.entries()].sort((x, y) => y[1] - x[1]).map(([emoji]) => emoji);
  return [...new Set([...top, ...fallback])].slice(0, count);
}

// "Mark unread" on someone else's message: the chat shows as unread from there until I read it again, without a push
// (mark_study_message_unread in 20261213100000_chat_mark_unread.sql)
export async function markUnread(messageId: number): Promise<void> {
  const { error } = await supabase.rpc("mark_study_message_unread", { p_message_id: messageId });
  if (error) throw new Error(`Couldn't mark it unread: ${error.message}`);
}

// Where the "New messages" line goes when a chat opens: the position of the first message that made it unread for
// me, or null when nothing is (my_first_unread_position in 20261227100000_chat_typing_unread_line.sql). It's only a
// guide, so if it can't be loaded (say, before that migration has run) the chat opens without the line.
export async function firstUnreadPosition(conversationId: number): Promise<number | null> {
  const { data, error } = await supabase.rpc("my_first_unread_position", { p_conversation_id: conversationId });
  if (error) {
    console.error(error);
    return null;
  }
  return typeof data === "number" ? data : null;
}

// Set, change or take back (null) my reaction. My row is changed if there is one (the policy only lets me
// change my own), and added if not. Two taps racing to add it: the loser changes the winner's row instead.
export async function react(messageId: number, emoji: Reaction | null): Promise<void> {
  const table = supabase.from("study_message_reactions");
  // Taking it back clears a sticker reaction too (the database clears the sticker when an emoji is picked)
  const change = emoji === null && !cardsMissing ? { emoji, sticker_id: null } : { emoji };
  const updated = await table.update(change).eq("message_id", messageId).select("id");
  if (updated.error) throw new Error(`Couldn't react: ${updated.error.message}`);
  if (updated.data.length > 0 || emoji === null) return;
  const inserted = await supabase.from("study_message_reactions").insert({ message_id: messageId, emoji });
  // 23505: a row appeared since the update looked
  if (inserted.error?.code === "23505") return react(messageId, emoji);
  if (inserted.error) throw new Error(`Couldn't react: ${inserted.error.message}`);
}

// React with one of my stickers (own or saved), or take it back with null
export async function reactSticker(messageId: number, stickerId: string | null): Promise<void> {
  if (stickerId === null) return react(messageId, null);
  const table = supabase.from("study_message_reactions");
  const updated = await table.update({ emoji: null, sticker_id: stickerId }).eq("message_id", messageId).select("id");
  if (updated.error) throw new Error(`Couldn't react: ${updated.error.message}`);
  if (updated.data.length > 0) return;
  const inserted = await supabase.from("study_message_reactions").insert({ message_id: messageId, sticker_id: stickerId });
  if (inserted.error?.code === "23505") return reactSticker(messageId, stickerId);
  if (inserted.error) throw new Error(`Couldn't react: ${inserted.error.message}`);
}

// Stick one of my stickers on a message, or move the one I stuck there. It's my reaction to that message, so it
// replaces an emoji I'd picked.
export async function stickSticker(messageId: number, stickerId: string, place: StickerPlace): Promise<void> {
  const p = fitPlace(place);
  const round = (v: number) => Math.round(v * 1000) / 1000;
  const change = {
    emoji: null,
    sticker_id: stickerId,
    sticker_x: round(p.x),
    sticker_y: round(p.y),
    sticker_size: round(p.size),
    sticker_turn: Math.round(p.turn),
  };
  const updated = await supabase.from("study_message_reactions").update(change).eq("message_id", messageId).select("id");
  if (updated.error) throw new Error(`Couldn't stick it: ${updated.error.message}`);
  if (updated.data.length > 0) return;
  const inserted = await supabase.from("study_message_reactions").insert({ message_id: messageId, ...change });
  if (inserted.error?.code === "23505") return stickSticker(messageId, stickerId, place);
  if (inserted.error) throw new Error(`Couldn't stick it: ${inserted.error.message}`);
}

// Upload a file to chat-files. Returns what a message needs to point at it. The name people see is kept on the
// message; the stored name is random, keeping only the extension, and says nothing about who uploaded it
// (files forwarded before forwarding was taken out keep it).
export async function uploadChatFile(file: File): Promise<{ path: string; name: string }> {
  if (file.size > MAX_FILE_BYTES) throw new Error("Files can be up to 25 MB.");
  if (file.size === 0) throw new Error("That file is empty.");
  const ext = /\.([A-Za-z0-9]{1,12})$/.exec(file.name)?.[1];
  const path = `${crypto.randomUUID()}${ext ? `.${ext}` : ""}`;
  const { error } = await supabase.storage
    .from(FILE_BUCKET)
    .upload(path, file, { contentType: file.type || "application/octet-stream" });
  // The database refuses an 11th file that hasn't been sent within a day (can_upload_chat_file in
  // 20261208144700_chat_file_cleanup.sql). Unsent ones are deleted after a day.
  if (error && /row-level security/i.test(error.message)) {
    throw new Error("You've attached too many files without sending them. Try again tomorrow.");
  }
  if (error) throw new Error(`Couldn't upload ${file.name}: ${error.message}`);
  return { path, name: file.name.slice(0, 200) };
}

// Signed links, kept so scrolling a chat doesn't ask for the same one again
const links = new Map<string, Promise<string>>();

// A link to a file in one of my chats. download: the browser saves it under its real name instead of opening it.
export function fileLink(path: string, name: string, download: boolean): Promise<string> {
  const cacheKey = `${download ? "d" : "v"}:${path}`;
  let link = links.get(cacheKey);
  if (!link) {
    link = supabase.storage
      .from(FILE_BUCKET)
      .createSignedUrl(path, LINK_SECONDS, download ? { download: name } : undefined)
      .then(({ data, error }) => {
        if (error || !data) throw new Error(`Couldn't open ${name}.`);
        return data.signedUrl;
      });
    links.set(cacheKey, link);
    // Forget it before it expires, and right away if it failed, so the next try signs a new one
    link.catch(() => links.delete(cacheKey));
    setTimeout(() => links.delete(cacheKey), (LINK_SECONDS - 5 * 60) * 1000);
  }
  return link;
}

// An attachment taken off before sending, so it doesn't sit in storage. Best effort: if it fails, the file is
// still deleted with my account.
export async function removeChatFile(path: string): Promise<void> {
  await supabase.storage.from(FILE_BUCKET).remove([path]);
}

// Deleting an account removes the database rows but not stored files, so the account page deletes mine first
// (my_chat_files lists them, since they aren't in a folder of mine)
export async function deleteMyChatFiles(): Promise<void> {
  const { data, error } = await supabase.rpc("my_chat_files");
  if (error) throw new Error(`Couldn't delete your chat files: ${error.message}`);
  const paths = (data as string[] | null) ?? [];
  for (let i = 0; i < paths.length; i += 100) {
    const { error: removeError } = await supabase.storage.from(FILE_BUCKET).remove(paths.slice(i, i + 100));
    if (removeError) throw new Error(`Couldn't delete your chat files: ${removeError.message}`);
  }
}

// What a message is, in a few words, for a reply's quote
export function messageSummary(
  message: Pick<ChatMessage, "body" | "gif_id" | "file_name" | "deleted_at" | "content_kind">,
): string {
  if (message.deleted_at) return "Message deleted";
  if (message.content_kind === "sticker") return "Sticker";
  if (message.body) return oneLine(message.body);
  return message.gif_id ? "GIF" : `📎 ${message.file_name ?? "File"}`;
}

// "48 KB", "3.2 MB"
export function fileSize(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Shown in the chat instead of as a download: the types every browser can draw
export function isImage(type: string | null): boolean {
  return type === "image/png" || type === "image/jpeg" || type === "image/gif" || type === "image/webp";
}
