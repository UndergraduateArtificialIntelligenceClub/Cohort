-- Tests for replying to a message: supabase/migrations/20261208140000_chat_replies.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_replies.sql`.
--
-- Ada (A) has a chat with Bea (B) and one with Cy (C) in TEST 994, and a study group with both, which Cy joins
-- after Bea has written. Eve (E) is in none of them. Everything is in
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
    early BIGINT;
    later BIGINT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    SELECT id INTO ac FROM public.study_matches WHERE user_a = a AND user_b = c;

    -- ---------- Replies ----------
    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'want to study Thursday?') RETURNING id INTO msg;
    INSERT INTO public.study_messages (match_id, body) VALUES (ac, 'hey Cy') RETURNING id INTO other_msg;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (match_id, body, reply_to) VALUES (ab, 'yes!', msg);
    BEGIN
        INSERT INTO public.study_messages (match_id, body, reply_to) VALUES (ab, 'sneaky', other_msg);
        RAISE EXCEPTION 'FAIL: B replied to a message from a chat B can''t read';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: you can only reply to a message you can read';

    -- Ada can read both chats, but a reply stays in the chat of the message it answers
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    BEGIN
        INSERT INTO public.study_messages (match_id, body, reply_to) VALUES (ab, 'wrong chat', other_msg);
        RAISE EXCEPTION 'FAIL: A replied in the chat with B to a message from the chat with C';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: a reply stays in its own chat';

    -- ---------- Group chats (#137) ----------
    grp := public.create_study_group('TEST 994', NULL, ARRAY[b, c]::UUID[], gen_random_uuid());
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (grp, 'before Cy') RETURNING id INTO early;
    INSERT INTO public.study_messages (conversation_id, body, reply_to) VALUES (grp, 'group reply', early);

    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    BEGIN
        INSERT INTO public.study_messages (conversation_id, body, reply_to) VALUES (grp, 'sneaky', early);
        RAISE EXCEPTION 'FAIL: C replied to a group message from before C joined';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    INSERT INTO public.study_messages (conversation_id, body) VALUES (grp, 'hi all') RETURNING id INTO later;
    INSERT INTO public.study_messages (conversation_id, body, reply_to) VALUES (grp, 'replying to myself', later);
    RAISE NOTICE 'ok: in a group you can reply to what you can see, not to messages from before you joined';

END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
