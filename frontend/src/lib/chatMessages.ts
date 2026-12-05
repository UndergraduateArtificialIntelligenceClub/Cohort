import { supabase } from "./supabase";
import type { ChatKey } from "./studyBuddy";

// Messages in a study buddy chat, pair or group: loading, sending, replies, reactions, forwarding, GIFs and files.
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
export async function loadQuickReactions(): Promise<string[]> {
  const { data, error } = await supabase.from("quick_reactions").select("emojis").maybeSingle();
  if (error) throw new Error(`Couldn't load your reactions: ${error.message}`);
  return (data?.emojis as string[] | undefined) ?? DEFAULT_REACTIONS;
}

export async function saveQuickReactions(emojis: string[]): Promise<void> {
  const { error } = await supabase.from("quick_reactions").upsert({ emojis }, { onConflict: "user_id" });
  if (error) throw new Error(`Couldn't save your reactions: ${error.message}`);
}

export type ChatMessage = {
  id: number;
  conversation_id: ChatKey;
  match_id: number | null;
  position: number;
  sender: string;
  body: string | null; // null for a GIF, or a file sent without a caption
  created_at: string;
  reply_to: number | null;
  forwarded: boolean;
  gif_id: string | null;
  file_path: string | null;
  file_name: string | null;
  file_size: number | null; // bytes, read from storage by the database
  file_type: string | null; // MIME type, from storage
};

// One person's reaction. emoji is null once they've taken it back (the row stays, see the migration).
export type MessageReaction = { message_id: number; user_id: string; emoji: Reaction | null };

// The database's limit (study_messages_body_check). Higher than before so pasted code fits.
export const MAX_MESSAGE = 4000;
// The chat-files bucket's limit
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
// How many messages one load fetches: the most recent ones when a chat opens, then this many more each time
// "Show older messages" is pressed
export const MAX_LOADED_MESSAGES = 500;
const FILE_BUCKET = "chat-files";
// Long enough to read or download a file after opening the chat; signed again after that
const LINK_SECONDS = 60 * 60;

const MESSAGE_COLUMNS =
  "id, conversation_id, match_id, position, sender, body, created_at, reply_to, forwarded, gif_id, file_path, file_name, file_size, file_type";

// What a message would send. Exactly one of body, gif_id or file is needed; a file can have a body as its caption.
export type Draft = {
  body?: string;
  gif_id?: string;
  file?: { path: string; name: string };
  reply_to?: number | null;
  forwarded?: boolean;
};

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
  const { data, error } = await history
    .order("position", { ascending: false })
    .limit(MAX_LOADED_MESSAGES + 1);
  if (error) throw new Error(`Couldn't load messages: ${error.message}`);
  const rows = data as ChatMessage[];
  return {
    messages: rows.slice(0, MAX_LOADED_MESSAGES).reverse(),
    truncated: rows.length > MAX_LOADED_MESSAGES,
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
    forwarded: draft.forwarded ?? false,
  };
}

// The sender is filled in by the database from the login, so it can't be faked
export async function sendMessage(chat: ChatKey, draft: Draft): Promise<ChatMessage> {
  if (!draft.body?.trim() && !draft.gif_id && !draft.file) throw new Error("Type a message first.");
  const { data, error } = await supabase
    .from("study_messages")
    .insert(draftRow(chat, draft))
    .select(MESSAGE_COLUMNS)
    .single();
  if (error) throw new Error(`Couldn't send: ${error.message}`);
  return data as ChatMessage;
}

// Forward copies the text, GIF or file into each chat, marked as forwarded. Never who wrote it, and never what it
// was replying to, since the other chat can't see that.
export async function forwardMessage(message: ChatMessage, chats: ChatKey[]): Promise<void> {
  const file = message.file_path && message.file_name ? { path: message.file_path, name: message.file_name } : undefined;
  const rows = chats.map((chat) =>
    draftRow(chat, { body: message.body ?? undefined, gif_id: message.gif_id ?? undefined, file, forwarded: true })
  );
  const { error } = await supabase.from("study_messages").insert(rows);
  if (error) throw new Error(`Couldn't forward: ${error.message}`);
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
    .select("message_id, user_id, emoji")
    .in("message_id", messageIds);
  if (error) throw new Error(`Couldn't load reactions: ${error.message}`);
  return data as MessageReaction[];
}

// Set, change or take back (null) my reaction. My row is changed if there is one (the policy only lets me
// change my own), and added if not. Two taps racing to add it: the loser changes the winner's row instead.
export async function react(messageId: number, emoji: Reaction | null): Promise<void> {
  const table = supabase.from("study_message_reactions");
  const updated = await table.update({ emoji }).eq("message_id", messageId).select("id");
  if (updated.error) throw new Error(`Couldn't react: ${updated.error.message}`);
  if (updated.data.length > 0 || emoji === null) return;
  const inserted = await supabase.from("study_message_reactions").insert({ message_id: messageId, emoji });
  // 23505: a row appeared since the update looked
  if (inserted.error?.code === "23505") return react(messageId, emoji);
  if (inserted.error) throw new Error(`Couldn't react: ${inserted.error.message}`);
}

// Upload a file to chat-files. Returns what a message needs to point at it. The name people see is kept on the
// message; the stored name is random, keeping only the extension, and says nothing about who uploaded it
// (forwarded files keep it).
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

// A message's text on one line, for a reply's quote and the chat list. Code fences are dropped, since those only
// show a line or two and the ``` marks would take up most of them.
export function oneLine(body: string): string {
  return body.replace(/```[^\n`]*\n?/g, " ").replace(/\s+/g, " ").trim();
}

// What a message is, in a few words, for a reply's quote
export function messageSummary(message: Pick<ChatMessage, "body" | "gif_id" | "file_name">): string {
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
