import { supabase } from "./supabase";
import type { ChatKey } from "./studyBuddy";

// Messages in a study buddy chat, pair or group: loading, sending, replies and forwarding. No UI here;
// components/StudyChatThread.tsx and ChatThread.tsx call these. The rules are in the supabase/migrations/*_chat_*.sql
// files, one per feature.
//
// A chat is named by its conversation id (ChatKey, #137), and the database's read policy on study_messages decides
// which messages someone can see, so nothing here depends on whether it's a pair chat or a group.

export type ChatMessage = {
  id: number;
  conversation_id: ChatKey;
  match_id: number | null;
  position: number;
  sender: string;
  body: string;
  created_at: string;
  reply_to: number | null;
  forwarded: boolean;
};

// The database's limit (study_messages_body_check)
export const MAX_MESSAGE = 2000;
// How much of a chat is loaded: the most recent messages
export const MAX_LOADED_MESSAGES = 500;

const MESSAGE_COLUMNS = "id, conversation_id, match_id, position, sender, body, created_at, reply_to, forwarded";

// What a message would send
export type Draft = {
  body: string;
  reply_to?: number | null;
  forwarded?: boolean;
};

export async function loadMessages(
  chat: ChatKey,
  afterPosition?: number,
): Promise<{ messages: ChatMessage[]; truncated: boolean }> {
  const history = supabase
    .from("study_messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", chat);
  if (afterPosition !== undefined) history.gt("position", afterPosition);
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
  return {
    conversation_id: chat,
    body: draft.body.trim().slice(0, MAX_MESSAGE),
    reply_to: draft.reply_to ?? null,
    forwarded: draft.forwarded ?? false,
  };
}

// The sender is filled in by the database from the login, so it can't be faked
export async function sendMessage(chat: ChatKey, draft: Draft): Promise<ChatMessage> {
  if (!draft.body.trim()) throw new Error("Type a message first.");
  const { data, error } = await supabase
    .from("study_messages")
    .insert(draftRow(chat, draft))
    .select(MESSAGE_COLUMNS)
    .single();
  if (error) throw new Error(`Couldn't send: ${error.message}`);
  return data as ChatMessage;
}

// Forward copies the text into each chat, marked as forwarded. Never who wrote it, and never what it was
// replying to, since the other chat can't see that.
export async function forwardMessage(message: ChatMessage, chats: ChatKey[]): Promise<void> {
  const rows = chats.map((chat) => draftRow(chat, { body: message.body, forwarded: true }));
  const { error } = await supabase.from("study_messages").insert(rows);
  if (error) throw new Error(`Couldn't forward: ${error.message}`);
}

// What a message is, in a few words, for a reply's quote
export function messageSummary(message: Pick<ChatMessage, "body">): string {
  return message.body;
}
