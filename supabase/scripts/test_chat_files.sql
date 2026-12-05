-- Tests for files: supabase/migrations/20261208144000_chat_files.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_files.sql`.
--
-- Ada (A) has a chat with Bea (B) and one with Cy (C) in TEST 994, and a study group with Bea and Dee (D), which
-- Dee joins after a file was sent. Eve (E) is in none of them. Everything is in
-- one transaction that is rolled back at the end, so nothing is kept. Run the whole file at once; running only
-- part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-chat-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-chat-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000f2', 'test-chat-c@ualberta.ca', '{"full_name": "Cy Test"}'),
    ('00000000-0000-4000-8000-0000000000f3', 'test-chat-d@ualberta.ca', '{"full_name": "Dee Test"}'),
    ('00000000-0000-4000-8000-0000000000f4', 'test-chat-e@ualberta.ca', '{"full_name": "Eve Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES
    ('TEST 994', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f1', 'Ada', 'Bea', now(), now()),
    ('TEST 994', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f2', 'Ada', 'Cy', now(), now()),
    ('TEST 994', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f3', 'Ada', 'Dee', now(), now());

SET LOCAL ROLE authenticated;
-- Supabase refuses a DELETE on storage tables unless this is on, which is what the Storage API does when it
-- deletes a file. The storage policies still decide which rows can go.
SET LOCAL storage.allow_delete_query = 'true';

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000f0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000000f1';
    c CONSTANT UUID := '00000000-0000-4000-8000-0000000000f2';
    d CONSTANT UUID := '00000000-0000-4000-8000-0000000000f3';
    e CONSTANT UUID := '00000000-0000-4000-8000-0000000000f4';
    ab BIGINT;
    ac BIGINT;
    msg BIGINT;
    other_msg BIGINT;
    file_msg BIGINT;
    a_file CONSTANT TEXT := '11111111-1111-4111-8111-111111111111.pdf';
    e_file CONSTANT TEXT := '22222222-2222-4222-8222-222222222222.png';
    g_file CONSTANT TEXT := '44444444-4444-4444-8444-444444444444.jpg';
    grp BIGINT;
    n INT;
    row_ RECORD;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    SELECT id INTO ac FROM public.study_matches WHERE user_a = a AND user_b = c;

    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'want to study Thursday?') RETURNING id INTO msg;
    INSERT INTO public.study_messages (match_id, body) VALUES (ac, 'hey Cy') RETURNING id INTO other_msg;

    -- ---------- Files ----------
    BEGIN
        INSERT INTO public.study_messages (match_id, file_path, file_name) VALUES (ab, a_file, 'notes.pdf');
        RAISE EXCEPTION 'FAIL: a message pointed at a file that was never uploaded';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    -- Storage records the uploader as owner_id, as the storage API does
    INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
    VALUES ('chat-files', a_file, a::text, '{"size": 48213, "mimetype": "application/pdf"}');
    INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
    VALUES ('chat-files', a || '/33333333-3333-4333-8333-333333333333.pdf', a::text, '{"size": 1}');
    BEGIN
        INSERT INTO public.study_messages (match_id, file_path, file_name)
        VALUES (ab, a || '/33333333-3333-4333-8333-333333333333.pdf', 'notes.pdf');
        RAISE EXCEPTION 'FAIL: a file path naming its uploader was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.study_messages (match_id, file_path) VALUES (ab, a_file);
        RAISE EXCEPTION 'FAIL: a file with no name was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.study_messages (match_id, body, file_name) VALUES (ab, 'x', 'notes.pdf');
        RAISE EXCEPTION 'FAIL: a file name with no file was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.study_messages (match_id, file_path, file_name, file_size)
        VALUES (ab, a_file, 'notes.pdf', 1);
        RAISE EXCEPTION 'FAIL: A set a file''s size by hand';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    INSERT INTO public.study_messages (match_id, file_path, file_name, body)
    VALUES (ab, a_file, 'notes.pdf', 'week 3 notes') RETURNING id INTO file_msg;
    SELECT * INTO row_ FROM public.study_messages WHERE id = file_msg;
    IF row_.file_size <> 48213 OR row_.file_type <> 'application/pdf' THEN
        RAISE EXCEPTION 'FAIL: the file''s size and type should come from storage, got % %', row_.file_size, row_.file_type;
    END IF;
    RAISE NOTICE 'ok: files are uploaded first, their paths don''t name the uploader, and their size is the real one';

    PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
    INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
    VALUES ('chat-files', e_file, e::text, '{"size": 10, "mimetype": "image/png"}');
    IF EXISTS (SELECT 1 FROM storage.objects WHERE name = a_file) THEN
        RAISE EXCEPTION 'FAIL: E can see a file from A and B''s chat';
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE name = a_file) THEN
        RAISE EXCEPTION 'FAIL: B should be able to download the file A sent them';
    END IF;
    BEGIN
        INSERT INTO public.study_messages (match_id, file_path, file_name) VALUES (ab, e_file, 'stolen.png');
        RAISE EXCEPTION 'FAIL: B sent a file B can''t read';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        DELETE FROM storage.objects WHERE name = a_file;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n <> 0 THEN
            RAISE EXCEPTION 'FAIL: B deleted A''s file';
        END IF;
    END;
    RAISE NOTICE 'ok: a file can only be read by people in a chat it was sent in, and only deleted by its uploader';

    -- ---------- Forward ----------
    -- A forwards B's message and A's own file to Cy. C can then read the file; E still can't.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (match_id, body, forwarded) VALUES (ac, 'yes!', true);
    INSERT INTO public.study_messages (match_id, file_path, file_name, forwarded) VALUES (ac, a_file, 'notes.pdf', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE name = a_file) THEN
        RAISE EXCEPTION 'FAIL: C should be able to download the file forwarded to them';
    END IF;
    -- And C can forward it on, since C can read it now
    INSERT INTO public.study_messages (match_id, file_path, file_name, forwarded) VALUES (ac, a_file, 'notes.pdf', true);
    RAISE NOTICE 'ok: forwarding copies the message, and the file becomes readable to the new chat';

    -- ---------- Group chats (#137) ----------
    -- Bea sends a photo to the group before Dee joins. Dee never gets it, and whoever leaves loses the group's
    -- files.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    grp := public.create_study_group('TEST 994', NULL, ARRAY[b, d]::UUID[], gen_random_uuid());
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
    VALUES ('chat-files', g_file, b::text, '{"size": 2048, "mimetype": "image/jpeg"}');
    INSERT INTO public.study_messages (conversation_id, file_path, file_name) VALUES (grp, g_file, 'board.jpg');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE name = g_file) THEN
        RAISE EXCEPTION 'FAIL: A should be able to download a file sent in A''s group';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    IF EXISTS (SELECT 1 FROM storage.objects WHERE name = g_file) THEN
        RAISE EXCEPTION 'FAIL: D can download a file sent before D joined the group';
    END IF;
    BEGIN
        INSERT INTO public.study_messages (conversation_id, file_path, file_name, forwarded)
        VALUES (grp, g_file, 'board.jpg', true);
        RAISE EXCEPTION 'FAIL: D re-sent a file from before D joined';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (conversation_id, file_path, file_name, forwarded) VALUES (grp, a_file, 'notes.pdf', true);
    PERFORM public.leave_study_group(grp);
    IF EXISTS (SELECT 1 FROM storage.objects WHERE name = g_file) THEN
        RAISE EXCEPTION 'FAIL: A can still download the group''s file after leaving';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE name = a_file) THEN
        RAISE EXCEPTION 'FAIL: D should be able to download the file A forwarded after D joined';
    END IF;
    RAISE NOTICE 'ok: in a group, files follow the messages: active members, sent after they joined';

    -- ---------- Replies still stay in their chat ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    BEGIN
        INSERT INTO public.study_messages (match_id, body, reply_to) VALUES (ab, 'wrong chat', other_msg);
        RAISE EXCEPTION 'FAIL: A replied in the chat with B to a message from the chat with C';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: this migration''s copy of the insert check keeps replies in their own chat';

    -- ---------- Swapping a sent file ----------
    -- A deletes the PDF and uploads something else under the same name. Nobody else gets the new content.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    DELETE FROM storage.objects WHERE name = a_file;
    INSERT INTO storage.objects (bucket_id, name, owner_id, metadata)
    VALUES ('chat-files', a_file, a::text, '{"size": 666, "mimetype": "text/html"}');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM storage.objects WHERE name = a_file) THEN
        RAISE EXCEPTION 'FAIL: B can read a file swapped in after it was sent';
    END IF;
    RAISE NOTICE 'ok: replacing a sent file doesn''t change what people were sent';

    -- ---------- Chat list previews ----------
    IF public.study_message_preview(NULL, 'abc', NULL) <> 'GIF'
       OR public.study_message_preview(NULL, NULL, 'notes.pdf') <> '📎 notes.pdf'
       OR public.study_message_preview('hi', NULL, 'notes.pdf') <> 'hi' THEN
        RAISE EXCEPTION 'FAIL: study_message_preview';
    END IF;
    RAISE NOTICE 'ok: study_message_preview names GIFs and files';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
