-- Study buddy chat: clean up files that were uploaded but never sent.
-- Run after 20261208144500_chat_previews.sql. Safe to run twice.
--
-- The app uploads a file as soon as it's attached, so pressing Send is instant. If the student closes the tab
-- instead of sending, or takes the file off and that delete fails, the file stays in the chat-files bucket with no
-- message pointing at it. Only the uploader can open it, but it still takes up storage, and the Storage API would
-- let anyone upload as many as they like without ever sending one. Two things stop that piling up:
-- 1. Nobody can have more than 10 unsent files from the last day (can_upload_chat_file). The composer takes one
--    file at a time, so a student never gets near this; it only stops someone filling the bucket through the API.
-- 2. Every hour, pg_cron asks the clean-chat-files Edge Function to delete files that have sat unsent for a day
--    (unsent_chat_files). Stored files have to be deleted through the Storage API, since deleting the row in SQL
--    leaves the file itself behind, which is why this is a function and not SQL.
-- The same rule also sweeps a file once every message pointing to it is gone, for example when its sender's
-- account was deleted some other way than the account page (which deletes their files itself).
--
-- Setup: deploy the function (supabase functions deploy clean-chat-files --no-verify-jwt). It uses the same
-- NOTIFY_SECRET and the same two Vault secrets as notifications (cohort_functions_url, cohort_notify_secret), so
-- there's nothing new to set. Without them the job quietly does nothing.

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Finding whether any message points to a stored file
CREATE INDEX IF NOT EXISTS study_messages_file_object_idx
    ON public.study_messages (file_object) WHERE file_object IS NOT NULL;

-- Can I upload another chat file: fewer than 10 of my uploads from the last day are still unsent. Only the last
-- day counts, so if the clean-up ever stops running, nobody is locked out for good.
CREATE OR REPLACE FUNCTION public.can_upload_chat_file()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT count(*) < 10
    FROM storage.objects o
    WHERE o.bucket_id = 'chat-files'
      AND o.owner_id = (SELECT auth.uid())::text
      AND o.created_at > now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM public.study_messages m WHERE m.file_object = o.id);
$$;

REVOKE EXECUTE ON FUNCTION public.can_upload_chat_file() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_chat_file() TO authenticated;

-- Same as 20261208144000_chat_files.sql, plus the limit above
DROP POLICY IF EXISTS "Chat files: upload" ON storage.objects;
CREATE POLICY "Chat files: upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'chat-files' AND public.can_upload_chat_file());

-- Files no message points to, uploaded more than a day ago, oldest first. A day leaves plenty of time to press
-- Send on a file that's attached. Only the Edge Function (service role) can ask.
CREATE OR REPLACE FUNCTION public.unsent_chat_files()
RETURNS SETOF TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT o.name
    FROM storage.objects o
    WHERE o.bucket_id = 'chat-files'
      AND o.created_at < now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM public.study_messages m WHERE m.file_object = o.id)
    ORDER BY o.created_at
    LIMIT 1000;
$$;

REVOKE EXECUTE ON FUNCTION public.unsent_chat_files() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unsent_chat_files() TO service_role;

-- Calls the Edge Function, only when there's something to delete. Same Vault secrets as kick_notifications()
-- (20261121120000_notifications.sql).
CREATE OR REPLACE FUNCTION public.kick_chat_file_cleanup()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    functions_url TEXT;
    notify_secret TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.unsent_chat_files()) THEN
        RETURN;
    END IF;

    SELECT decrypted_secret INTO functions_url FROM vault.decrypted_secrets WHERE name = 'cohort_functions_url';
    SELECT decrypted_secret INTO notify_secret FROM vault.decrypted_secrets WHERE name = 'cohort_notify_secret';
    IF functions_url IS NULL OR notify_secret IS NULL THEN
        RETURN;
    END IF;

    PERFORM net.http_post(
        url := rtrim(functions_url, '/') || '/clean-chat-files',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', notify_secret),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.kick_chat_file_cleanup() FROM public, anon, authenticated;

-- Running this again just replaces the job. At 17 past, away from the other jobs on the hour.
SELECT cron.schedule('cohort-chat-file-cleanup', '17 * * * *', 'SELECT public.kick_chat_file_cleanup()');
