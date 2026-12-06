-- Tests for "Mark unread": supabase/migrations/20261213100000_chat_mark_unread.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_chat_mark_unread.sql`.
--
-- Ada (A) and Bea (B) have a chat in TEST 992. Eve (E) isn't in it. Everything is in one transaction that is rolled
-- back at the end, so nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000d0', 'test-unread-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000d1', 'test-unread-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000d4', 'test-unread-e@ualberta.ca', '{"full_name": "Eve Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES ('TEST 992', '00000000-0000-4000-8000-0000000000d0', '00000000-0000-4000-8000-0000000000d1', 'Ada', 'Bea', now(), now());

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000d0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000000d1';
    e CONSTANT UUID := '00000000-0000-4000-8000-0000000000d4';
    ab BIGINT;
    chat BIGINT;
    first_msg BIGINT;
    last_msg BIGINT;
    bea_msg BIGINT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'first') RETURNING id, conversation_id INTO first_msg, chat;
    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'second') RETURNING id INTO last_msg;

    -- Bea reads everything, then marks Ada's first message unread
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'from Bea') RETURNING id INTO bea_msg;
    PERFORM public.mark_study_conversation_read(chat, bea_msg);
    IF (SELECT unread FROM public.my_study_conversations() WHERE conversation_id = chat) THEN
        RAISE EXCEPTION 'FAIL: the chat should be read before marking it unread';
    END IF;
    PERFORM public.mark_study_message_unread(first_msg);
    IF NOT (SELECT unread FROM public.my_study_conversations() WHERE conversation_id = chat) THEN
        RAISE EXCEPTION 'FAIL: the chat should be unread after "Mark unread"';
    END IF;
    IF public.study_buddy_unread_count() < 1 THEN
        RAISE EXCEPTION 'FAIL: the unread count should include the chat';
    END IF;
    RAISE NOTICE 'ok: Mark unread makes the chat unread from that message';

    -- Reading to the bottom again clears it
    PERFORM public.mark_study_conversation_read(chat, bea_msg);
    IF (SELECT unread FROM public.my_study_conversations() WHERE conversation_id = chat) THEN
        RAISE EXCEPTION 'FAIL: reading to the bottom should clear Mark unread';
    END IF;
    RAISE NOTICE 'ok: reading the chat again marks it read';

    -- Not my own message, and not in someone else's chat
    BEGIN
        PERFORM public.mark_study_message_unread(bea_msg);
        RAISE EXCEPTION 'FAIL: Bea marked her own message unread';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM public.mark_study_message_unread(first_msg);
        RAISE EXCEPTION 'FAIL: Eve marked a message unread in a chat she isn''t in';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: only someone else''s message, in my own chat';

    -- Mark it unread once more, for the push check below
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.mark_study_message_unread(last_msg);
END;
$$;

RESET ROLE;

-- Marking a chat unread is recorded as already pushed, so it never sends a "new message" push
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.conversation_members m
        JOIN public.study_matches pair ON pair.course = 'TEST 992'
        JOIN public.conversations c ON c.match_id = pair.id AND c.id = m.conversation_id
        WHERE m.user_id = '00000000-0000-4000-8000-0000000000d1'
          AND NOT EXISTS (
              SELECT 1 FROM public.study_conversation_alerts alert
              WHERE alert.conversation_id = m.conversation_id AND alert.user_id = m.user_id
                AND alert.unread_generation = m.unread_generation
          )
    ) THEN
        RAISE EXCEPTION 'FAIL: Mark unread should count as already pushed';
    END IF;
    RAISE NOTICE 'ok: Mark unread doesn''t send a push';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
