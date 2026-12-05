-- Study buddy chat: send GIFs from GIPHY.
-- Run after 20261205142000_chat_reactions.sql. Safe to run twice.
--
-- study_messages.gif_id is a GIPHY id. Only the id is stored and the app builds the GIPHY address, so a message
-- can't point the other person's browser at any other site. A GIF is a message of its own, with no text, so body
-- can now be empty when there's a GIF.
-- This never asks which chat a message is in: it lets study_messages' own read policy decide what the sender can
-- see. Group chats (#137) move messages from match_id to a conversation id; they should alter study_messages in
-- place, so the columns the chat features add stay.

ALTER TABLE public.study_messages ALTER COLUMN body DROP NOT NULL;
ALTER TABLE public.study_messages ADD COLUMN IF NOT EXISTS gif_id TEXT;

ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_has_content;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_has_content
    CHECK (body IS NOT NULL OR gif_id IS NOT NULL);
-- A GIF is its own message, with no text
ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_gif_check;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_gif_check
    CHECK (gif_id IS NULL OR (gif_id ~ '^[A-Za-z0-9]{1,64}$' AND body IS NULL));

GRANT INSERT (gif_id) ON public.study_messages TO authenticated;
