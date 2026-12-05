-- Tests for cleaning up unsent chat files: supabase/migrations/20261208144700_chat_file_cleanup.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_file_cleanup.sql`.
--
-- Ada (A) has a chat with Bea (B) in TEST 995. Everything is in one transaction that is rolled back at the end, so
-- nothing is kept and no stored file is touched (the Edge Function is never called). Run the whole file at once;
-- running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000e0', 'test-clean-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000e1', 'test-clean-b@ualberta.ca', '{"full_name": "Bea Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
VALUES ('TEST 995', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e1', 'Ada', 'Bea');

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000e0';
    ab BIGINT;
    sent_file CONSTANT TEXT := 'e0e0e0e0-0000-4000-8000-000000000000.pdf';
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    -- After signing in as A: the chat is only visible to the people in it
    SELECT id INTO ab FROM public.study_matches WHERE course = 'TEST 995';

    -- A sent file doesn't count towards the limit
    INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
    VALUES ('chat-files', sent_file, a::text, '{"size": 10, "mimetype": "application/pdf"}');
    INSERT INTO public.study_messages (match_id, file_path, file_name) VALUES (ab, sent_file, 'notes.pdf');

    -- 10 unsent uploads are fine
    FOR i IN 1..10 LOOP
        INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
        VALUES ('chat-files', format('e0e0e0e0-0000-4000-8000-%s.pdf', lpad(i::text, 12, '0')), a::text, '{"size": 10}');
    END LOOP;
    -- The 11th isn't
    BEGIN
        INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
        VALUES ('chat-files', 'e0e0e0e0-0000-4000-8000-000000000011.pdf', a::text, '{"size": 10}');
        RAISE EXCEPTION 'FAIL: an 11th unsent file was accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: at most 10 unsent files, and sent ones don''t count';

    BEGIN
        PERFORM public.unsent_chat_files();
        RAISE EXCEPTION 'FAIL: a student can list unsent files';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: only the clean-up can list unsent files';
END;
$$;

RESET ROLE;

-- A day later: the unsent ones are listed for deleting, the sent one isn't, and A can upload again
UPDATE storage.objects SET created_at = now() - interval '25 hours'
WHERE bucket_id = 'chat-files' AND owner_id = '00000000-0000-4000-8000-0000000000e0';

SET LOCAL ROLE service_role;

DO $$
DECLARE
    listed TEXT[] := ARRAY(SELECT public.unsent_chat_files());
BEGIN
    IF NOT listed @> ARRAY['e0e0e0e0-0000-4000-8000-000000000001.pdf', 'e0e0e0e0-0000-4000-8000-000000000010.pdf'] THEN
        RAISE EXCEPTION 'FAIL: unsent files older than a day should be listed, got %', listed;
    END IF;
    IF 'e0e0e0e0-0000-4000-8000-000000000000.pdf' = ANY (listed) THEN
        RAISE EXCEPTION 'FAIL: a sent file was listed for deleting';
    END IF;
END;
$$;

RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e0","role":"authenticated"}', true);

DO $$
BEGIN
    IF NOT public.can_upload_chat_file() THEN
        RAISE EXCEPTION 'FAIL: unsent files from more than a day ago still count towards the limit';
    END IF;
    RAISE NOTICE 'ok: files unsent for a day are cleaned up and stop counting';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
