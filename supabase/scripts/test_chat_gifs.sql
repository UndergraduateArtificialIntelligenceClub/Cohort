-- Tests for GIFs: supabase/migrations/20261205143000_chat_gifs.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_gifs.sql`.
--
-- Ada (A) has a chat with Bea (B) and one with Cy (C) in TEST 994. Eve (E) is in none of them. Everything is in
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
