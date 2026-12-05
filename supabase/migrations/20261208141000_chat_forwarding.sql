-- Study buddy chat: forward a message to some of my other chats, pair or group, like WhatsApp.
-- Run after 20261208140000_chat_replies.sql. Safe to run twice.
--
-- A forward is an ordinary new message in each chosen chat, sent by whoever forwarded it, so the existing send
-- policy already decides where it can go (an open pair chat, or a group they're an active member of).
-- study_messages.forwarded marks the copy so the app can label it "Forwarded". Only the content is copied, never
-- who first wrote it or what it was replying to.

ALTER TABLE public.study_messages ADD COLUMN IF NOT EXISTS forwarded BOOLEAN NOT NULL DEFAULT false;

GRANT INSERT (forwarded) ON public.study_messages TO authenticated;
