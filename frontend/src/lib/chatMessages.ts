import { supabase } from "./supabase";

// Messages in a study buddy chat: sending, replies and forwarding. No UI here;
// components/ChatThread.tsx calls these. The rules are in the supabase/migrations/*_chat_*.sql files, one per feature.
//
// Nothing here knows which kind of chat a message is in. A chat is named by ChatKey, which is the column(s) to
// match and to insert, so group chats (#137) only have to change that one type.
export type ChatKey = { match_id: number };

export type ChatMessage = {
  id: number;
  sender: string;
  body: string;
  created_at: string;
  reply_to: number | null;
  forwarded: boolean;
};

// The database's limit (study_messages_body_check)
export const MAX_MESSAGE = 2000;
// How much of a chat is loaded: the most recent messages
const MAX_LOADED_MESSAGES = 500;

const MESSAGE_COLUMNS = "id, sender, body, created_at, reply_to, forwarded";

// What a message would send
export type Draft = {
  body: string;
  reply_to?: number | null;
  forwarded?: boolean;
};

export async function loadMessages(chat: ChatKey): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from("study_messages")
    .select(MESSAGE_COLUMNS)
    .match(chat)
    // Newest first with a limit, then turned around: Supabase returns at most 1,000 rows, and oldest-first
    // would cut off the messages just sent in a very long chat
    .order("created_at", { ascending: false })
    .limit(MAX_LOADED_MESSAGES);
  if (error) throw new Error(`Couldn't load messages: ${error.message}`);
  return (data as ChatMessage[]).reverse();
}

function draftRow(chat: ChatKey, draft: Draft) {
  return {
    ...chat,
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
