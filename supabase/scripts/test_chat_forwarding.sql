-- Tests for forwarding: supabase/migrations/20261208141000_chat_forwarding.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_forwarding.sql`.
--
-- Ada (A) has a chat with Bea (B) and one with Cy (C) in TEST 994, and a study group with Bea. Eve (E) is in none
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
    e CONSTANT UUID := '00000000-0000-4000-8000-0000000000f4';
    ab BIGINT;
    ac BIGINT;
    msg BIGINT;
    other_msg BIGINT;
    row_ RECORD;
    grp BIGINT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    SELECT id INTO ac FROM public.study_matches WHERE user_a = a AND user_b = c;

    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'want to study Thursday?') RETURNING id INTO msg;
    INSERT INTO public.study_messages (match_id, body) VALUES (ac, 'hey Cy') RETURNING id INTO other_msg;

    -- ---------- Forward ----------
    -- Bea writes, and Ada forwards it into her chat with Cy
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'see you there');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (match_id, body, forwarded) VALUES (ac, 'see you there', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    SELECT * INTO row_ FROM public.study_messages WHERE match_id = ac AND body = 'see you there';
    IF NOT row_.forwarded OR row_.sender <> a THEN
        RAISE EXCEPTION 'FAIL: C should see the copy as forwarded, sent by A (never by B)';
    END IF;
    IF (SELECT forwarded FROM public.study_messages WHERE id = other_msg) THEN
        RAISE EXCEPTION 'FAIL: a message typed normally should not be marked forwarded';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
    BEGIN
        INSERT INTO public.study_messages (match_id, body, forwarded) VALUES (ac, 'let me in', true);
        RAISE EXCEPTION 'FAIL: E forwarded into a chat E isn''t in';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: a forwarded copy is marked, is sent by whoever forwarded it, and only into their own chats';

    -- ---------- Into a group (#137) ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    grp := public.create_study_group('TEST 994', NULL, ARRAY[b, c]::UUID[], gen_random_uuid());
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (conversation_id, body, forwarded) VALUES (grp, 'hey Cy', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    IF NOT EXISTS (SELECT 1 FROM public.study_messages WHERE conversation_id = grp AND forwarded AND sender = a) THEN
        RAISE EXCEPTION 'FAIL: B should see what A forwarded into the group';
    END IF;
    -- Cy is only invited, not a member yet
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    BEGIN
        INSERT INTO public.study_messages (conversation_id, body, forwarded) VALUES (grp, 'let me in', true);
        RAISE EXCEPTION 'FAIL: C forwarded into a group C hasn''t joined';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: forwarding into a group needs an active membership';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
