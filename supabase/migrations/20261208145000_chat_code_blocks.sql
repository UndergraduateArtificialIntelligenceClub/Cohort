-- Study buddy chat: room for code blocks.
-- Run after 20261208144000_chat_files.sql. Safe to run twice.
--
-- The app turns ``` fences in a message into highlighted code blocks; the database stores them as plain text.
-- Pasted code needs more room than chat, so a message can now be up to 4000 characters (it was 2000).

ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_body_check;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_body_check
    CHECK (body IS NULL OR char_length(btrim(body)) BETWEEN 1 AND 4000);
