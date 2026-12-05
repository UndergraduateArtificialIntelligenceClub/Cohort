-- Study buddy chat: reply to a message, like Discord and WhatsApp.
-- Run after the study group migrations (20261206100000_study_conversations.sql to
-- 20261206150000_study_group_join_markers.sql). Safe to run twice.
--
-- study_messages.reply_to is the message this one answers: one the sender can read, in the same chat.
-- Who can read a message is left to study_messages' own read policy, which is the group chat rule (#137): an
-- active member, and only messages sent after their latest join. So a late joiner can't reply to (and quote)
-- anything from before they joined.

ALTER TABLE public.study_messages
    ADD COLUMN IF NOT EXISTS reply_to BIGINT REFERENCES public.study_messages (id) ON DELETE SET NULL;

-- Checks what a column can't, as the person sending (so their read policy applies): the message they reply to
-- is one they can read, in the chat they're sending to. Triggers run in name order, so
-- study_messages_assign_conversation (20261206100000_study_conversations.sql) has already filled in
-- conversation_id for apps that still send match_id.
CREATE OR REPLACE FUNCTION public.study_messages_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.reply_to IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.study_messages WHERE id = NEW.reply_to AND conversation_id = NEW.conversation_id
    ) THEN
        RAISE EXCEPTION 'That message was not found.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_messages_before_insert ON public.study_messages;
CREATE TRIGGER study_messages_before_insert
BEFORE INSERT ON public.study_messages
FOR EACH ROW EXECUTE FUNCTION public.study_messages_before_insert();

-- Added to the columns people could already send (conversation_id, match_id, body)
GRANT INSERT (reply_to) ON public.study_messages TO authenticated;

REVOKE EXECUTE ON FUNCTION public.study_messages_before_insert() FROM public, anon, authenticated;
