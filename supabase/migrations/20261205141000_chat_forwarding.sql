-- Study buddy chat: forward a message to some of my other chats, like WhatsApp.
-- Run after 20261205140000_chat_replies.sql. Safe to run twice.
--
-- A forward is an ordinary new message in each chosen chat, sent by whoever forwarded it, so the existing send
-- policy already decides where it can go. study_messages.forwarded marks the copy so the app can label it
-- "Forwarded". Only the content is copied, never who first wrote it or what it was replying to.
-- This never asks which chat a message is in: it lets study_messages' own read policy decide what the sender can
-- see. Group chats (#137) move messages from match_id to a conversation id; they should alter study_messages in
-- place, so the columns the chat features add stay.

ALTER TABLE public.study_messages ADD COLUMN IF NOT EXISTS forwarded BOOLEAN NOT NULL DEFAULT false;

GRANT INSERT (forwarded) ON public.study_messages TO authenticated;
