-- Study buddy chat: attach any file, up to 25 MB.
-- Run after 20261208143000_chat_gifs.sql. Safe to run twice.
--
-- One file per message, in the private chat-files storage bucket, with an optional caption in body. The database
-- fills in the file's size and type from storage, and which stored file it is (file_object), so the uploader
-- can't swap in different content later. The type is what the uploader's browser said; the app only uses it to
-- decide whether to show a picture. Stored names are random and don't name the uploader, since a forwarded file
-- keeps its name.
-- This never asks which chat a message is in: it lets study_messages' own read policy decide what someone can see
-- (#137: an active member, and only messages sent after their latest join), so it's the same in pair chats and
-- groups. A file sent in a group before someone joined is one they can't download, and leaving a group loses
-- access to its files.

ALTER TABLE public.study_messages
    ADD COLUMN IF NOT EXISTS file_path TEXT,
    ADD COLUMN IF NOT EXISTS file_name TEXT,
    ADD COLUMN IF NOT EXISTS file_size BIGINT,
    ADD COLUMN IF NOT EXISTS file_type TEXT,
    ADD COLUMN IF NOT EXISTS file_object UUID;

-- A message is text, a GIF or a file now
ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_has_content;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_has_content
    CHECK (body IS NOT NULL OR gif_id IS NOT NULL OR file_path IS NOT NULL);
-- A GIF is its own message, with no text or file
ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_gif_check;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_gif_check
    CHECK (gif_id IS NULL OR (gif_id ~ '^[A-Za-z0-9]{1,64}$' AND body IS NULL AND file_path IS NULL));
-- "<random id>.<ext>" in chat-files, with the name people see kept here. Not in a folder named after the
-- uploader: a forwarded file keeps its path, and that would tell the new chat who first sent it.
ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_file_check;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_file_check
    CHECK (
        (file_path IS NULL AND file_name IS NULL)
        OR (
            file_path IS NOT NULL
            AND file_name IS NOT NULL
            AND file_path ~ '^[0-9a-f-]{36}(\.[A-Za-z0-9]{1,12})?$'
            AND char_length(btrim(file_name)) BETWEEN 1 AND 200
        )
    );

CREATE INDEX IF NOT EXISTS study_messages_file_idx ON public.study_messages (file_path) WHERE file_path IS NOT NULL;

-- Same as 20261208140000_chat_replies.sql, plus files: the file exists and is one the sender can read (their own
-- upload, or one in a message they can read, for Forward), and its real size and type are filled in
CREATE OR REPLACE FUNCTION public.study_messages_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    stored storage.objects;
BEGIN
    IF NEW.reply_to IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.study_messages WHERE id = NEW.reply_to AND conversation_id = NEW.conversation_id
    ) THEN
        RAISE EXCEPTION 'That message was not found.';
    END IF;

    IF NEW.file_path IS NOT NULL THEN
        SELECT * INTO stored FROM storage.objects WHERE bucket_id = 'chat-files' AND name = NEW.file_path;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That file was not found. Try attaching it again.';
        END IF;
        NEW.file_object := stored.id;
        NEW.file_size := (stored.metadata ->> 'size')::bigint;
        NEW.file_type := left(stored.metadata ->> 'mimetype', 100);
    ELSE
        NEW.file_object := NULL;
        NEW.file_size := NULL;
        NEW.file_type := NULL;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_messages_before_insert ON public.study_messages;
CREATE TRIGGER study_messages_before_insert
BEFORE INSERT ON public.study_messages
FOR EACH ROW EXECUTE FUNCTION public.study_messages_before_insert();

-- file_object, file_size and file_type come from storage
GRANT INSERT (file_path, file_name) ON public.study_messages TO authenticated;

-- What a chat list shows for a message: its text, or "GIF", or the file's name. my_study_conversations
-- (20261206120000_study_conversation_access.sql) is left alone here, so the app shows "Sent a GIF or file" for now;
-- its next rewrite should use this for last_body.
CREATE OR REPLACE FUNCTION public.study_message_preview(p_body TEXT, p_gif TEXT, p_file TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT coalesce(left(p_body, 140), CASE WHEN p_gif IS NOT NULL THEN 'GIF' END, '📎 ' || left(p_file, 140));
$$;

-- ---------------------------------------------------------------------------------------------------
-- Files: a private bucket, up to 25 MB, any type. You can read a file when it's your own (storage records who
-- uploaded it) or it's the exact stored file a message you can read points to (study_messages' policy decides
-- that). A new upload under the same name is a new stored file, so it doesn't replace what people were sent.
-- ---------------------------------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('chat-files', 'chat-files', false, 26214400)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit;

DROP POLICY IF EXISTS "Chat files: upload into your own folder" ON storage.objects;
DROP POLICY IF EXISTS "Chat files: upload" ON storage.objects;
CREATE POLICY "Chat files: upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'chat-files');

DROP POLICY IF EXISTS "Chat files: read the ones in your chats" ON storage.objects;
CREATE POLICY "Chat files: read the ones in your chats"
ON storage.objects
FOR SELECT
TO authenticated
USING (
    bucket_id = 'chat-files'
    AND (
        owner_id = (SELECT auth.uid())::text
        OR EXISTS (
            SELECT 1 FROM public.study_messages m WHERE m.file_path = objects.name AND m.file_object = objects.id
        )
    )
);

-- Deleting your account deletes your files first (components/DeleteAccount.tsx), since storage keeps them
-- after the account is gone
DROP POLICY IF EXISTS "Chat files: delete your own" ON storage.objects;
CREATE POLICY "Chat files: delete your own"
ON storage.objects
FOR DELETE
TO authenticated
USING (bucket_id = 'chat-files' AND owner_id = (SELECT auth.uid())::text);

-- The files I uploaded, for deleting my account (storage's own list only goes by folder)
CREATE OR REPLACE FUNCTION public.my_chat_files()
RETURNS SETOF TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT name FROM storage.objects WHERE bucket_id = 'chat-files' AND owner_id = (SELECT auth.uid())::text;
$$;

REVOKE EXECUTE ON FUNCTION public.my_chat_files() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_chat_files() TO authenticated;
