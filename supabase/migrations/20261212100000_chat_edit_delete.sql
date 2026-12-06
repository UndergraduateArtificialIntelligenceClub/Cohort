-- Study buddy chat: edit and delete your own messages, and forwarding is taken out.
-- Run after 20261211100000_friends.sql. Safe to run twice.
--
-- Edit: whoever sent a message can change its text, or a file's caption, while the chat can still take messages
-- (study_message_chat_open(), the same rule as reacting). edited_at records when, and the app says "Edited".
-- A GIF has no text, so it can only be deleted.
--
-- Delete: whoever sent a message can delete it for everyone, under the same rule. The row stays, so the chat's
-- order and unread counts don't change, but its text, GIF and file are cleared and deleted_at is set; the app shows
-- "Message deleted" in its place, in the chat list and in a reply's quote. Its file then has no message pointing to
-- it, so only the uploader can open it, and the clean-up (20261208144700_chat_file_cleanup.sql) deletes it from
-- storage, unless an older forwarded copy still points to it. A report that was already sent keeps its own copy of
-- the chat, so deleting a message afterwards doesn't hide it from the moderation team.
--
-- Both are plain UPDATEs on study_messages, not a SECURITY DEFINER function: the update policy asks
-- study_message_chat_open(), which asks the read policy, so who can see and change what stays decided in one place.
-- People can only update body and deleted_at (the grant below), and the trigger decides what each may do.
--
-- Forwarding: the app no longer offers it. Messages forwarded before keep their "Forwarded" label, and new
-- messages can't be marked forwarded. The forwarded column's grant stays, because apps still open in a tab send
-- forwarded = false with every message until they reload.

ALTER TABLE public.study_messages
    ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- A message is text, a GIF or a file, unless it was deleted, and then it's none of them
ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_has_content;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_has_content
    CHECK (deleted_at IS NOT NULL OR body IS NOT NULL OR gif_id IS NOT NULL OR file_path IS NOT NULL);
ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_deleted_check;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_deleted_check
    CHECK (deleted_at IS NULL OR (body IS NULL AND gif_id IS NULL AND file_path IS NULL AND file_name IS NULL));

-- What an update may change. Only body (an edit) and deleted_at (a delete) can be sent; anything else here is the
-- database's own work, like reply_to being cleared when a message it pointed to is removed with an account, and
-- passes through untouched.
CREATE OR REPLACE FUNCTION public.study_messages_before_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
        IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL THEN
            RAISE EXCEPTION 'That message was already deleted.';
        END IF;
        -- The time is the database's, and everything the message said goes, including what it replied to
        NEW.deleted_at := now();
        NEW.edited_at := NULL;
        NEW.body := NULL;
        NEW.gif_id := NULL;
        NEW.file_path := NULL;
        NEW.file_name := NULL;
        NEW.file_size := NULL;
        NEW.file_type := NULL;
        NEW.file_object := NULL;
        NEW.reply_to := NULL;
        NEW.forwarded := false;
        RETURN NEW;
    END IF;

    IF NEW.body IS DISTINCT FROM OLD.body THEN
        IF OLD.deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'That message was deleted.';
        END IF;
        IF OLD.gif_id IS NOT NULL THEN
            RAISE EXCEPTION 'A GIF can''t be edited.';
        END IF;
        -- Same as sending: trimmed, and a file's caption can be taken off, but a text message can't be emptied
        NEW.body := nullif(btrim(NEW.body), '');
        IF NEW.body IS NULL AND OLD.file_path IS NULL THEN
            RAISE EXCEPTION 'A message can''t be empty. Delete it instead.';
        END IF;
        IF NEW.body IS NOT DISTINCT FROM OLD.body THEN
            RETURN NEW;
        END IF;
        NEW.edited_at := now();
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_messages_before_update ON public.study_messages;
CREATE TRIGGER study_messages_before_update
BEFORE UPDATE ON public.study_messages
FOR EACH ROW EXECUTE FUNCTION public.study_messages_before_update();

REVOKE EXECUTE ON FUNCTION public.study_messages_before_update() FROM public, anon, authenticated;

-- My own messages, in a chat I can still send in. study_message_chat_open() asks the read policy too, so a group
-- message from before I rejoined can't be changed.
DROP POLICY IF EXISTS "Senders can edit or delete their own messages" ON public.study_messages;
CREATE POLICY "Senders can edit or delete their own messages" ON public.study_messages
FOR UPDATE TO authenticated
USING (sender = (SELECT auth.uid()) AND public.study_message_chat_open(id))
WITH CHECK (sender = (SELECT auth.uid()));

GRANT UPDATE (body, deleted_at) ON public.study_messages TO authenticated;

-- No new forwards. Its own trigger, so study_messages_before_insert (newest copy in 20261208144000_chat_files.sql)
-- is left alone.
CREATE OR REPLACE FUNCTION public.study_messages_no_forwarding()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.forwarded THEN
        RAISE EXCEPTION 'Forwarding was turned off. Reload Cohort to get the newest version.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_messages_no_forwarding ON public.study_messages;
CREATE TRIGGER study_messages_no_forwarding
BEFORE INSERT ON public.study_messages
FOR EACH ROW EXECUTE FUNCTION public.study_messages_no_forwarding();

REVOKE EXECUTE ON FUNCTION public.study_messages_no_forwarding() FROM public, anon, authenticated;

-- The chat list's preview of a deleted message (my_study_conversations, newest copy in
-- 20261208144500_chat_previews.sql). Only a deleted message has no text, GIF or file.
CREATE OR REPLACE FUNCTION public.study_message_preview(p_body TEXT, p_gif TEXT, p_file TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT coalesce(
        left(p_body, 140),
        CASE WHEN p_gif IS NOT NULL THEN 'GIF' END,
        '📎 ' || left(p_file, 140),
        'Message deleted'
    );
$$;
