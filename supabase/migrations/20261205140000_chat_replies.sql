-- Study buddy chat: reply to a message, like Discord and WhatsApp.
-- Run after 20261204120000_weight_range.sql. Safe to run twice.
--
-- study_messages.reply_to is the message this one answers. It can only be a message the sender can read.
-- This never asks which chat a message is in: it lets study_messages' own read policy decide what the sender can
-- see. Group chats (#137) move messages from match_id to a conversation id; they should alter study_messages in
-- place, so the columns the chat features add stay.

ALTER TABLE public.study_messages
    ADD COLUMN IF NOT EXISTS reply_to BIGINT REFERENCES public.study_messages (id) ON DELETE SET NULL;

-- Checks what a column can't, as the person sending (so their read policy applies): the message they reply to
-- is one they can read
CREATE OR REPLACE FUNCTION public.study_messages_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.reply_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.study_messages WHERE id = NEW.reply_to) THEN
        RAISE EXCEPTION 'That message was not found.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_messages_before_insert ON public.study_messages;
CREATE TRIGGER study_messages_before_insert
BEFORE INSERT ON public.study_messages
FOR EACH ROW EXECUTE FUNCTION public.study_messages_before_insert();

-- Added to the columns people could already send (match_id, body)
GRANT INSERT (reply_to) ON public.study_messages TO authenticated;

REVOKE EXECUTE ON FUNCTION public.study_messages_before_insert() FROM public, anon, authenticated;
