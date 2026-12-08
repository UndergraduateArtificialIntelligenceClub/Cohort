-- Tests for live pings: supabase/migrations/20261221100000_live_pings.sql.
--
-- How to run: after running that migration and the ones before it, paste the whole file into Supabase → SQL Editor
-- and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_live_pings.sql`. In CI it runs on PGlite, where
-- realtime.send() and realtime.topic() are stand-ins (supabase/ci/run-tests.mjs).
--
-- Ada (A) has a chat with Bea (B) and one with Dee (D) in TEST 993. Later she starts a group with Bea and Dee, which
-- Dee joins after Bea has written. Eve (E) is in none of them. Pings are read the way Realtime reads them: as the
-- person, with realtime.topic() set to the channel being joined, through realtime.messages' policy. Everything is
-- in one transaction that is rolled back at the end, so nothing is kept (not even a ping).
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000e0', 'test-live-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000e1', 'test-live-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000e3', 'test-live-d@ualberta.ca', '{"full_name": "Dee Test"}'),
    ('00000000-0000-4000-8000-0000000000e4', 'test-live-e@ualberta.ca', '{"full_name": "Eve Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES
    ('TEST 993', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e1', 'Ada', 'Bea', now(), now()),
    ('TEST 993', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e3', 'Ada', 'Dee', now(), now());

-- How many pings `who` gets on their own channel: of this event, about this message (any, if null). Read as them.
-- realtime.messages' policy decides whether someone may join a channel (it looks at realtime.topic(), not at the
-- row), and a channel carries the rows sent to its topic, so this filters on the topic too.
CREATE FUNCTION pg_temp.pings(who UUID, ev TEXT, msg BIGINT DEFAULT NULL) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    n INT;
    was TEXT := current_setting('request.jwt.claims', true);
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    PERFORM set_config('realtime.topic', 'user:' || who, true);
    SELECT count(*) INTO n FROM realtime.messages
    WHERE topic = realtime.topic() AND event = ev AND (msg IS NULL OR (payload ->> 'message_id')::BIGINT = msg);
    PERFORM set_config('request.jwt.claims', was, true);
    RETURN n;
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000e0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000000e1';
    d CONSTANT UUID := '00000000-0000-4000-8000-0000000000e3';
    e CONSTANT UUID := '00000000-0000-4000-8000-0000000000e4';
    ab BIGINT;
    msg BIGINT;
    grp BIGINT;
    early BIGINT;
    later BIGINT;
    n INT;
BEGIN
    -- ---------- Pair chats ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'secret plans for Thursday') RETURNING id INTO msg;

    IF pg_temp.pings(a, 'message', msg) <> 1 OR pg_temp.pings(b, 'message', msg) <> 1 THEN
        RAISE EXCEPTION 'FAIL: both people in the chat should get one ping for a new message';
    END IF;
    IF pg_temp.pings(d, 'message', msg) <> 0 OR pg_temp.pings(e, 'message', msg) <> 0 THEN
        RAISE EXCEPTION 'FAIL: someone outside the chat got a ping for its message';
    END IF;

    -- A ping says which chat and message, never what it says (Supabase's realtime.send() adds a random "id")
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM set_config('realtime.topic', 'user:' || b, true);
    IF EXISTS (
        SELECT 1 FROM realtime.messages
        WHERE topic = realtime.topic() AND event = 'message' AND (payload - 'conversation_id' - 'message_id' - 'id' <> '{}'::JSONB
                                     OR payload::TEXT LIKE '%secret%')
    ) THEN
        RAISE EXCEPTION 'FAIL: a ping carried more than the chat and message ids';
    END IF;

    -- Only your own channel: B can't join A's (the policy lets nothing through), though A has pings
    PERFORM set_config('realtime.topic', 'user:' || a, true);
    IF EXISTS (SELECT 1 FROM realtime.messages) THEN
        RAISE EXCEPTION 'FAIL: B could read pings on A''s channel';
    END IF;
    BEGIN
        INSERT INTO realtime.messages (topic, extension, event, payload) VALUES ('user:' || a, 'broadcast', 'message', '{}');
        RAISE EXCEPTION 'FAIL: B sent a ping from the app';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: new messages ping only the chat''s people, with ids only, on channels only they can join';

    -- Edits and reactions
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    UPDATE public.study_messages SET body = 'plans for Thursday' WHERE id = msg;
    IF pg_temp.pings(b, 'message_changed', msg) <> 1 THEN
        RAISE EXCEPTION 'FAIL: an edit didn''t ping the other person';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (msg, '👍');
    UPDATE public.study_message_reactions SET emoji = NULL WHERE message_id = msg;
    IF pg_temp.pings(a, 'reaction', msg) <> 2 OR pg_temp.pings(e, 'reaction', msg) <> 0 THEN
        RAISE EXCEPTION 'FAIL: a reaction and taking it back should ping the chat''s people, and only them';
    END IF;
    RAISE NOTICE 'ok: edits and reactions ping the chat';

    -- ---------- Groups (#137) ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    grp := public.create_study_group('TEST 993', NULL, ARRAY[b, d]::UUID[], gen_random_uuid());
    IF pg_temp.pings(d, 'refresh') = 0 THEN
        RAISE EXCEPTION 'FAIL: an invitation didn''t tell the invitee''s inbox to reload';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (grp, 'before Dee') RETURNING id INTO early;
    IF pg_temp.pings(d, 'message', early) <> 0 THEN
        RAISE EXCEPTION 'FAIL: D got a ping for a group message while only invited';
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);

    -- Something done to a message from before Dee joined doesn't ping her, not even its id
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    UPDATE public.study_messages SET body = 'before Dee (edited)' WHERE id = early;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (early, '🔥');
    IF pg_temp.pings(d, 'message_changed', early) <> 0 OR pg_temp.pings(d, 'reaction', early) <> 0 THEN
        RAISE EXCEPTION 'FAIL: D got a ping about a message from before D joined';
    END IF;
    IF pg_temp.pings(a, 'message_changed', early) <> 1 THEN
        RAISE EXCEPTION 'FAIL: A didn''t get a ping for B''s edit';
    END IF;

    INSERT INTO public.study_messages (conversation_id, body) VALUES (grp, 'hi all') RETURNING id INTO later;
    IF pg_temp.pings(d, 'message', later) <> 1 OR pg_temp.pings(b, 'message', later) <> 1 THEN
        RAISE EXCEPTION 'FAIL: group members didn''t get a ping for a new message';
    END IF;

    -- Bea leaves: nothing after that reaches her
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.leave_study_group(grp);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (grp, 'after Bea') RETURNING id INTO later;
    IF pg_temp.pings(b, 'message', later) <> 0 OR pg_temp.pings(d, 'message', later) <> 1 THEN
        RAISE EXCEPTION 'FAIL: after leaving, B still got pings (or D stopped getting them)';
    END IF;
    RAISE NOTICE 'ok: group pings follow the join boundary and stop after leaving';

    -- The functions that send pings can't be called from the app
    BEGIN
        PERFORM public.live_ping(ARRAY[e], 'message', '{}'::JSONB);
        RAISE EXCEPTION 'FAIL: the app could send a ping';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: pings can only come from the database';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
