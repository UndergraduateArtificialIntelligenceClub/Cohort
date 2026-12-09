-- Tests for typing and the "New messages" line: supabase/migrations/20261227100000_chat_typing_unread_line.sql.
--
-- How to run: after running that migration and the ones before it, paste the whole file into Supabase → SQL Editor
-- and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_typing_unread_line.sql`. In CI it runs on
-- PGlite, where realtime.topic() is a stand-in (supabase/ci/run-tests.mjs).
--
-- Ada (A) and Bea (B) have a chat in TEST 994. Eve (E) isn't in it. Joining a channel is checked the way Realtime
-- checks it: as the person, with realtime.topic() set to the channel, through realtime.messages' policies (SELECT to
-- hear it, INSERT to send on it). Everything is in one transaction that is rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-typing-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-typing-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000f4', 'test-typing-e@ualberta.ca', '{"full_name": "Eve Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES ('TEST 994', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f1', 'Ada', 'Bea', now(), now());

-- One stored broadcast on the chat's channel, so "can hear it" has a row to see
INSERT INTO realtime.messages (topic, extension, event, payload)
SELECT 'chat:' || chat.id, 'broadcast', 'typing', '{}'::JSONB
FROM public.conversations chat
JOIN public.study_matches pair ON pair.id = chat.match_id
WHERE pair.course = 'TEST 994';

-- Act as `who` on channel `channel`
CREATE FUNCTION pg_temp.act(who UUID, channel TEXT DEFAULT '') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    PERFORM set_config('realtime.topic', channel, true);
END;
$$;

-- Whether `who` may join `channel` to hear it
CREATE FUNCTION pg_temp.can_hear(who UUID, channel TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.act(who, channel);
    RETURN EXISTS (SELECT 1 FROM realtime.messages WHERE topic = channel);
END;
$$;

-- Whether `who` may send on `channel` from the app
CREATE FUNCTION pg_temp.can_say(who UUID, channel TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.act(who, channel);
    INSERT INTO realtime.messages (topic, extension, event, payload) VALUES (channel, 'broadcast', 'typing', '{}');
    RETURN true;
EXCEPTION WHEN insufficient_privilege THEN
    RETURN false;
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000f0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000000f1';
    e CONSTANT UUID := '00000000-0000-4000-8000-0000000000f4';
    ab BIGINT;
    chat BIGINT;
    channel TEXT;
    first_msg BIGINT;
    second_msg BIGINT;
    first_pos BIGINT;
    second_pos BIGINT;
BEGIN
    PERFORM pg_temp.act(a);
    SELECT conversation_id, match_id INTO chat, ab FROM public.my_study_conversations() WHERE course = 'TEST 994';
    IF chat IS NULL THEN
        RAISE EXCEPTION 'FAIL: setup: A has no chat in TEST 994';
    END IF;
    channel := 'chat:' || chat;

    -- ---------- Typing ----------
    IF NOT pg_temp.can_hear(a, channel) OR NOT pg_temp.can_hear(b, channel) THEN
        RAISE EXCEPTION 'FAIL: the chat''s people should be able to hear who is typing';
    END IF;
    IF pg_temp.can_hear(e, channel) THEN
        RAISE EXCEPTION 'FAIL: someone outside the chat could hear who is typing in it';
    END IF;
    IF NOT pg_temp.can_say(a, channel) OR NOT pg_temp.can_say(b, channel) THEN
        RAISE EXCEPTION 'FAIL: the chat''s people should be able to say they are typing';
    END IF;
    IF pg_temp.can_say(e, channel) THEN
        RAISE EXCEPTION 'FAIL: someone outside the chat could send on its channel';
    END IF;
    RAISE NOTICE 'ok: only the chat''s people hear and say who is typing';

    -- Channel names that aren't exactly chat:<id> get nothing, and "user:" channels still can't be sent on
    IF pg_temp.can_hear(a, channel || 'x') OR pg_temp.can_hear(a, ' ' || channel) OR pg_temp.can_hear(a, 'chat:0' || chat)
       OR pg_temp.can_say(a, 'chat:') OR pg_temp.can_say(a, 'user:' || a) OR pg_temp.can_say(a, 'user:' || b) THEN
        RAISE EXCEPTION 'FAIL: a channel name other than chat:<id> was let through';
    END IF;
    RAISE NOTICE 'ok: other channel names are refused';

    -- ---------- The "New messages" line ----------
    PERFORM pg_temp.act(a);
    PERFORM public.mark_study_conversation_read(chat, NULL);
    IF public.my_first_unread_position(chat) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: an empty chat that was opened has no unread line';
    END IF;

    PERFORM pg_temp.act(b);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (chat, 'first') RETURNING id, position INTO first_msg, first_pos;
    INSERT INTO public.study_messages (conversation_id, body) VALUES (chat, 'second') RETURNING id, position INTO second_msg, second_pos;
    IF public.my_first_unread_position(chat) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: your own messages never make a chat unread for you';
    END IF;

    PERFORM pg_temp.act(a);
    IF public.my_first_unread_position(chat) IS DISTINCT FROM first_pos THEN
        RAISE EXCEPTION 'FAIL: the line should go above B''s first new message (got %, expected %)',
            public.my_first_unread_position(chat), first_pos;
    END IF;
    -- My own message after theirs doesn't move the line
    INSERT INTO public.study_messages (conversation_id, body) VALUES (chat, 'reply');
    IF public.my_first_unread_position(chat) IS DISTINCT FROM first_pos THEN
        RAISE EXCEPTION 'FAIL: replying moved the line';
    END IF;

    PERFORM public.mark_study_conversation_read(chat, second_msg);
    IF public.my_first_unread_position(chat) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: a read chat still has an unread line';
    END IF;

    PERFORM public.mark_study_message_unread(second_msg);
    IF public.my_first_unread_position(chat) IS DISTINCT FROM second_pos THEN
        RAISE EXCEPTION 'FAIL: after Mark unread, the line should be above that message';
    END IF;
    RAISE NOTICE 'ok: the line follows the read marker and Mark unread';

    PERFORM pg_temp.act(e);
    IF public.my_first_unread_position(chat) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: someone outside the chat learned something about its messages';
    END IF;

    -- ---------- Once the chat ends ----------
    PERFORM pg_temp.act(a);
    PERFORM public.end_study_match(ab);
    IF pg_temp.can_say(a, channel) OR pg_temp.can_say(b, channel) THEN
        RAISE EXCEPTION 'FAIL: an ended chat could still say who is typing';
    END IF;
    RAISE NOTICE 'ok: an ended chat is quiet';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
