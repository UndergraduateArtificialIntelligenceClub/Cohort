-- Run after the conversation migrations. All fixtures roll back.
BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-00000000b101', 'test-conversations-a@ualberta.ca'),
    ('00000000-0000-4000-8000-00000000b102', 'test-conversations-b@ualberta.ca'),
    ('00000000-0000-4000-8000-00000000b103', 'test-conversations-c@ualberta.ca');

INSERT INTO public.study_matches
    (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, ended_at, created_at)
VALUES
    ('TEST 901', '00000000-0000-4000-8000-00000000b101', '00000000-0000-4000-8000-00000000b102',
     'Ada', 'Bea', now() - interval '90 minutes', NULL, now() - interval '2 days'),
    ('TEST 902', '00000000-0000-4000-8000-00000000b101', '00000000-0000-4000-8000-00000000b103',
     'Ada', 'Cy', now(), now(), now() - interval '3 days'),
    ('TEST 903', '00000000-0000-4000-8000-00000000b102', '00000000-0000-4000-8000-00000000b103',
     'Bea', 'Cy', now(), NULL, now() - interval '1 day');

INSERT INTO public.study_messages (match_id, sender, body, created_at)
SELECT id, user_b, 'pair history', now() - interval '60 minutes'
FROM public.study_matches WHERE course IN ('TEST 901', 'TEST 902');

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.study_matches pair
        WHERE pair.course IN ('TEST 901', 'TEST 902', 'TEST 903')
          AND (
              SELECT count(*) FROM public.conversations chat
              JOIN public.conversation_members member ON member.conversation_id = chat.id
              WHERE chat.match_id = pair.id AND chat.kind = 'pair'
                AND member.user_id IN (pair.user_a, pair.user_b) AND member.joined_after_position = 0
                AND member.read_at IS NOT DISTINCT FROM
                    CASE WHEN member.user_id = pair.user_a THEN pair.user_a_read_at ELSE pair.user_b_read_at END
          ) <> 2
    ) THEN
        RAISE EXCEPTION 'Pair creation did not preserve participants and read timestamps.';
    END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b101","role":"authenticated"}';

DO $$
DECLARE
    open_pair BIGINT := (SELECT id FROM public.study_matches WHERE course = 'TEST 901');
    ended_pair BIGINT := (SELECT id FROM public.study_matches WHERE course = 'TEST 902');
    chat_id BIGINT := (SELECT id FROM public.conversations WHERE match_id = open_pair);
    new_message public.study_messages;
BEGIN
    IF public.study_buddy_unread_count() <> 1 OR (SELECT count(*) FROM public.my_study_chats()) <> 1 THEN
        RAISE EXCEPTION 'The legacy inbox did not retain pair ordering eligibility or unread state.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.study_messages
        WHERE match_id = ended_pair AND body = 'pair history' AND created_at = now() - interval '60 minutes'
    ) THEN
        RAISE EXCEPTION 'An ended pair lost read access to historical messages.';
    END IF;
    BEGIN
        INSERT INTO public.study_messages (match_id, body) VALUES (ended_pair, 'should fail');
        RAISE EXCEPTION 'An ended pair accepted a new message.';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    BEGIN
        INSERT INTO public.study_messages (match_id, conversation_id, body) VALUES (ended_pair, chat_id, 'should fail');
        RAISE EXCEPTION 'Mismatched conversation and legacy IDs were accepted.';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    INSERT INTO public.study_messages (match_id, body) VALUES (open_pair, 'legacy write')
    RETURNING * INTO new_message;
    IF new_message.conversation_id <> chat_id THEN
        RAISE EXCEPTION 'A legacy write did not receive its conversation ID.';
    END IF;
    INSERT INTO public.study_messages (conversation_id, body) VALUES (chat_id, 'conversation write')
    RETURNING * INTO new_message;
    IF new_message.match_id <> open_pair OR new_message.position <> 3 THEN
        RAISE EXCEPTION 'A conversation write did not retain legacy addressing and stable order.';
    END IF;
    PERFORM public.mark_study_match_read(open_pair);
    IF public.study_buddy_unread_count() <> 0 THEN
        RAISE EXCEPTION 'A legacy read failed to clear the unified badge.';
    END IF;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b103","role":"authenticated"}';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.my_study_conversations() WHERE course = 'TEST 903' AND unread AND last_message_id IS NULL
    ) THEN
        RAISE EXCEPTION 'An unopened pair with no messages did not count as unread.';
    END IF;
END;
$$;

RESET ROLE;
SELECT 'ALL TESTS PASSED' AS result;
ROLLBACK;
