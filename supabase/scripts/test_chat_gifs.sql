-- Tests for GIFs: supabase/migrations/20261208143000_chat_gifs.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_gifs.sql`.
--
-- Ada (A) has a chat with Bea (B) and one with Cy (C) in TEST 994, and a study group with both. Eve (E) is in none
-- of them. Everything is in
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
    ('00000000-0000-4000-8000-0000000000f4', 'test-chat-e@ualberta.ca', '{"full_name": "Eve Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES
    ('TEST 994', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f1', 'Ada', 'Bea', now(), now()),
    ('TEST 994', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f2', 'Ada', 'Cy', now(), now());

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000f0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000000f1';
    c CONSTANT UUID := '00000000-0000-4000-8000-0000000000f2';
    ab BIGINT;
    ac BIGINT;
    msg BIGINT;
    other_msg BIGINT;
    grp BIGINT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    SELECT id INTO ac FROM public.study_matches WHERE user_a = a AND user_b = c;

    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'want to study Thursday?') RETURNING id INTO msg;
    INSERT INTO public.study_messages (match_id, body) VALUES (ac, 'hey Cy') RETURNING id INTO other_msg;

    -- ---------- GIFs ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (match_id, gif_id) VALUES (ab, '3o7TKSjRrfIPjeiVyM');
    BEGIN
        INSERT INTO public.study_messages (match_id, gif_id) VALUES (ab, 'https://evil.example/x.gif');
        RAISE EXCEPTION 'FAIL: a GIF id that is really an address was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.study_messages (match_id, gif_id, body) VALUES (ab, 'abc', 'and text');
        RAISE EXCEPTION 'FAIL: a GIF with text was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.study_messages (match_id) VALUES (ab);
        RAISE EXCEPTION 'FAIL: an empty message was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    RAISE NOTICE 'ok: GIFs are a bare GIPHY id, on their own';

    -- ---------- Group chats (#137) ----------
    -- The chat list names a GIF as "GIF" once 20261208144500_chat_previews.sql has run, and leaves its text empty
    -- before then
    grp := public.create_study_group('TEST 994', NULL, ARRAY[b, c]::UUID[], gen_random_uuid());
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (conversation_id, gif_id) VALUES (grp, '3o7TKSjRrfIPjeiVyM');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    IF NOT EXISTS (
        SELECT 1 FROM public.my_study_conversations()
        WHERE conversation_id = grp AND coalesce(last_body, 'GIF') = 'GIF' AND last_at IS NOT NULL AND NOT last_from_me AND unread
    ) THEN
        RAISE EXCEPTION 'FAIL: B''s chat list should show the group''s GIF as an unread message';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    RAISE NOTICE 'ok: GIFs go into groups, and the chat list shows them';

    -- ---------- Ended chats ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    PERFORM public.end_study_match(ac);
    BEGIN
        INSERT INTO public.study_messages (match_id, gif_id) VALUES (ac, 'abc');
        RAISE EXCEPTION 'FAIL: C sent a GIF after the chat ended';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: no GIFs get into an ended chat';
    END;
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
