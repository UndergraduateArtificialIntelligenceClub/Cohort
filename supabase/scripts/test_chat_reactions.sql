-- Tests for reactions: supabase/migrations/20261208142000_chat_reactions.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_reactions.sql`.
--
-- Ada (A) has a chat with Bea (B) and one with Cy (C) in TEST 994. Later she starts a study group with Bea and
-- Dee (D), which Dee joins after Bea has written. Eve (E) is in none of them. Everything is in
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
    late_msg BIGINT;
    n INT;
    row_ RECORD;
    grp BIGINT;
    early BIGINT;
    later BIGINT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    SELECT id INTO ac FROM public.study_matches WHERE user_a = a AND user_b = c;

    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'want to study Thursday?') RETURNING id INTO msg;
    INSERT INTO public.study_messages (match_id, body) VALUES (ac, 'hey Cy') RETURNING id INTO other_msg;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    -- ---------- Reactions ----------
    INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (msg, '👍');
    UPDATE public.study_message_reactions SET emoji = '🔥' WHERE message_id = msg;
    -- Any emoji, including skin tones, flags, keycaps and joined ones; never text
    FOR row_ IN SELECT unnest(ARRAY['🫠', '👍🏽', '🏳️‍🌈', '🇨🇦', '1️⃣', '❤️‍🔥', '🧑🏾‍💻', '©️', '⭐']) AS e LOOP
        UPDATE public.study_message_reactions SET emoji = row_.e WHERE message_id = msg;
    END LOOP;
    FOR row_ IN SELECT unnest(ARRAY['you suck', 'lol', '🔥lol', '<b>', '1', ' ', '', 'ok👍']) AS e LOOP
        BEGIN
            UPDATE public.study_message_reactions SET emoji = row_.e WHERE message_id = msg;
            RAISE EXCEPTION 'FAIL: the reaction "%" was saved', row_.e;
        EXCEPTION WHEN check_violation THEN NULL;
        END;
    END LOOP;
    UPDATE public.study_message_reactions SET emoji = '🔥' WHERE message_id = msg;
    BEGIN
        INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (msg, '😂');
        RAISE EXCEPTION 'FAIL: B reacted twice to one message';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.study_message_reactions (message_id, user_id, emoji) VALUES (msg, a, '👍');
        RAISE EXCEPTION 'FAIL: B reacted as A';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (msg, '❤️');
    UPDATE public.study_message_reactions SET emoji = '😢' WHERE message_id = msg AND user_id = b;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN
        RAISE EXCEPTION 'FAIL: A changed B''s reaction';
    END IF;
    SELECT count(*) INTO n FROM public.study_message_reactions WHERE message_id = msg AND emoji IS NOT NULL;
    IF n <> 2 THEN
        RAISE EXCEPTION 'FAIL: A should see both reactions, saw %', n;
    END IF;
    UPDATE public.study_message_reactions SET emoji = NULL WHERE message_id = msg AND user_id = a;
    IF (SELECT emoji FROM public.study_message_reactions WHERE message_id = msg AND user_id = b) <> '🔥' THEN
        RAISE EXCEPTION 'FAIL: B''s reaction should still be 🔥';
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM public.study_message_reactions WHERE message_id = msg) THEN
        RAISE EXCEPTION 'FAIL: E can see reactions in a chat E isn''t in';
    END IF;
    BEGIN
        INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (msg, '👍');
        RAISE EXCEPTION 'FAIL: E reacted in a chat E isn''t in';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: reactions are one per person, any emoji but never text, your own, and only on messages you can read';

    -- ---------- Quick reactions ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.quick_reactions (emojis) VALUES (ARRAY['❤️', '😂', '🥀', '😭', '💀', '🙏']);
    UPDATE public.quick_reactions SET emojis = ARRAY['🔥', '😂', '🥀', '😭', '💀', '🙏'];
    BEGIN
        UPDATE public.quick_reactions SET emojis = ARRAY['❤️', '😂', '🥀', '😭', '💀'];
        RAISE EXCEPTION 'FAIL: five quick reactions were saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.quick_reactions SET emojis = ARRAY['❤️', '😂', '🥀', '😭', '💀', 'lol'];
        RAISE EXCEPTION 'FAIL: a word was saved as a quick reaction';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.quick_reactions SET emojis = ARRAY['❤️', '😂', '🥀', '😭', '💀', NULL];
        RAISE EXCEPTION 'FAIL: an empty quick reaction was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.quick_reactions (user_id, emojis) VALUES (a, ARRAY['❤️', '😂', '🥀', '😭', '💀', '🙏']);
        RAISE EXCEPTION 'FAIL: B saved quick reactions for A';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM public.quick_reactions) THEN
        RAISE EXCEPTION 'FAIL: A can see B''s quick reactions';
    END IF;
    RAISE NOTICE 'ok: quick reactions are six emoji, your own, and private';

    -- ---------- Ended chats ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (other_msg, '👍');
    INSERT INTO public.study_messages (match_id, body) VALUES (ac, 'bye for now') RETURNING id INTO late_msg;
    PERFORM public.end_study_match(ac);
    UPDATE public.study_message_reactions SET emoji = '🔥' WHERE message_id = other_msg;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN
        RAISE EXCEPTION 'FAIL: C changed a reaction after the chat ended';
    END IF;
    BEGIN
        INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (late_msg, '😂');
        RAISE EXCEPTION 'FAIL: C reacted after the chat ended';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: no reactions get into an ended chat';

    -- ---------- Group chats (#137) ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    grp := public.create_study_group('TEST 994', NULL, ARRAY[b, d]::UUID[], gen_random_uuid());
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (grp, 'before Dee') RETURNING id INTO early;
    INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (early, '😂');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (early, '🔥');

    -- Dee is only invited so far: no reactions seen or added
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM public.study_message_reactions WHERE message_id = early) THEN
        RAISE EXCEPTION 'FAIL: D sees reactions in a group D hasn''t joined';
    END IF;
    BEGIN
        INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (early, '👍');
        RAISE EXCEPTION 'FAIL: D reacted in a group D hasn''t joined';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    -- Dee joins: still nothing from before, but the messages after are fine
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    IF EXISTS (SELECT 1 FROM public.study_message_reactions WHERE message_id = early) THEN
        RAISE EXCEPTION 'FAIL: D sees reactions on a message from before D joined';
    END IF;
    BEGIN
        INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (early, '👍');
        RAISE EXCEPTION 'FAIL: D reacted to a message from before D joined';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    INSERT INTO public.study_messages (conversation_id, body) VALUES (grp, 'hi all') RETURNING id INTO later;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_message_reactions (message_id, emoji) VALUES (later, '❤️');

    -- Bea leaves: her reactions stay, but she can't see the group's reactions or change hers any more
    PERFORM public.leave_study_group(grp);
    IF EXISTS (SELECT 1 FROM public.study_message_reactions WHERE message_id IN (early, later)) THEN
        RAISE EXCEPTION 'FAIL: B still sees the group''s reactions after leaving';
    END IF;
    UPDATE public.study_message_reactions SET emoji = '💀' WHERE message_id = later;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN
        RAISE EXCEPTION 'FAIL: B changed a reaction in a group B left';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
    SELECT count(*) INTO n FROM public.study_message_reactions WHERE message_id = later AND emoji IS NOT NULL;
    IF n <> 1 THEN
        RAISE EXCEPTION 'FAIL: D should still see B''s reaction from before B left, saw %', n;
    END IF;
    RAISE NOTICE 'ok: in a group, only active members see and add reactions';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
