-- Tests for naming GIFs and files in the chat list and in reports: supabase/migrations/20261208144500_chat_previews.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_previews.sql`.
--
-- Ada (A) and Bea (B) have a pair chat in TEST 993, and a study group with Dee (D). Bea sends a GIF and a file;
-- Ada reports the GIF in the group, then reports Bea in the pair chat. Everything is in one transaction that is
-- rolled back at the end, so nothing is kept. Run the whole file at once; running only part of it may skip the
-- ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000009a0', 'test-preview-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000009a1', 'test-preview-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000009a3', 'test-preview-d@ualberta.ca', '{"full_name": "Dee Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES
    ('TEST 993', '00000000-0000-4000-8000-0000000009a0', '00000000-0000-4000-8000-0000000009a1', 'Ada', 'Bea', now(), now()),
    ('TEST 993', '00000000-0000-4000-8000-0000000009a0', '00000000-0000-4000-8000-0000000009a3', 'Ada', 'Dee', now(), now());

-- Kept for the checks after RESET ROLE, since study_buddy_reports is only readable by the team
CREATE TEMP TABLE preview_ids (name TEXT PRIMARY KEY, id BIGINT);
GRANT ALL ON preview_ids TO authenticated;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000009a0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000009a1';
    d CONSTANT UUID := '00000000-0000-4000-8000-0000000009a3';
    b_file CONSTANT TEXT := '55555555-5555-4555-8555-555555555555.pdf';
    ab BIGINT;
    grp BIGINT;
    gif_msg BIGINT;
    preview TEXT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    grp := public.create_study_group('TEST 993', NULL, ARRAY[b, d]::UUID[], gen_random_uuid());

    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);

    -- ---------- Chat list ----------
    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'hi Ada');
    INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
    VALUES ('chat-files', b_file, b::text, '{"size": 1200, "mimetype": "application/pdf"}');
    INSERT INTO public.study_messages (match_id, file_path, file_name) VALUES (ab, b_file, 'notes.pdf');
    INSERT INTO public.study_messages (conversation_id, gif_id) VALUES (grp, 'abc123') RETURNING id INTO gif_msg;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT last_body INTO preview FROM public.my_study_conversations() WHERE match_id = ab;
    IF preview IS DISTINCT FROM '📎 notes.pdf' THEN
        RAISE EXCEPTION 'FAIL: the chat list showed % for a file, not 📎 notes.pdf', preview;
    END IF;
    SELECT last_body INTO preview FROM public.my_study_conversations() WHERE conversation_id = grp;
    IF preview IS DISTINCT FROM 'GIF' THEN
        RAISE EXCEPTION 'FAIL: the chat list showed % for a GIF, not GIF', preview;
    END IF;
    SELECT last_body INTO preview FROM public.my_study_chats() WHERE id = ab;
    IF preview IS DISTINCT FROM '📎 notes.pdf' THEN
        RAISE EXCEPTION 'FAIL: the older pair chat list showed % for a file', preview;
    END IF;
    RAISE NOTICE 'ok: the chat list names GIFs and files';

    -- ---------- Reports (group first: the pair report blocks Bea, which takes Ada out of the group) ----------
    PERFORM public.report_study_group_message(grp, gif_msg, 'Rude GIF');
    PERFORM public.report_study_buddy(ab, 'Sent me something rude');
    INSERT INTO preview_ids VALUES ('ab', ab), ('grp', grp), ('gif', gif_msg);
END;
$$;

RESET ROLE;

DO $$
DECLARE
    evidence JSONB;
BEGIN
    SELECT messages INTO evidence FROM public.study_buddy_reports
    WHERE message_id = (SELECT id FROM preview_ids WHERE name = 'gif');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(evidence) m
                   WHERE m ->> 'from' = 'reported' AND m ->> 'gif_id' = 'abc123') THEN
        RAISE EXCEPTION 'FAIL: a group report lost the reported GIF: %', evidence;
    END IF;

    SELECT messages INTO evidence FROM public.study_buddy_reports
    WHERE match_id = (SELECT id FROM preview_ids WHERE name = 'ab');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(evidence) m
                   WHERE m ->> 'file_name' = 'notes.pdf'
                     AND m ->> 'file_path' = '55555555-5555-4555-8555-555555555555.pdf'
                     AND m ->> 'body' IS NULL) THEN
        RAISE EXCEPTION 'FAIL: a pair report lost the file: %', evidence;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(evidence) m WHERE m ->> 'body' = 'hi Ada') THEN
        RAISE EXCEPTION 'FAIL: a pair report lost the text messages: %', evidence;
    END IF;
    RAISE NOTICE 'ok: reports keep GIFs and files';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
