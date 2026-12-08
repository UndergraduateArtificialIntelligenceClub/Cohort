-- Run after the conversation migrations. All fixtures roll back.
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-00000000b301', 'test-chat-access-a@ualberta.ca', '{"full_name":"Ada Owner"}'),
    ('00000000-0000-4000-8000-00000000b302', 'test-chat-access-b@ualberta.ca', '{"full_name":"Bea Member"}'),
    ('00000000-0000-4000-8000-00000000b303', 'test-chat-access-c@ualberta.ca', '{"full_name":"Cy Member"}'),
    ('00000000-0000-4000-8000-00000000b304', 'test-chat-access-d@ualberta.ca', '{"full_name":"Dee Member"}'),
    ('00000000-0000-4000-8000-00000000b305', 'test-chat-access-e@ualberta.ca', '{"full_name":"Eve Outsider"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES
    ('TEST 921', '00000000-0000-4000-8000-00000000b301', '00000000-0000-4000-8000-00000000b302',
     'Ada', 'Bea', now(), now()),
    ('TEST 921', '00000000-0000-4000-8000-00000000b301', '00000000-0000-4000-8000-00000000b303',
     'Ada', 'Cy', now(), now()),
    ('TEST 921', '00000000-0000-4000-8000-00000000b301', '00000000-0000-4000-8000-00000000b304',
     'Ada', 'Dee', now(), now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b301","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := public.create_study_group('TEST 921', NULL, ARRAY[
        '00000000-0000-4000-8000-00000000b302', '00000000-0000-4000-8000-00000000b303'
    ]::UUID[], '00000000-0000-4000-8000-00000000b311');
BEGIN
    PERFORM set_config('test.study_conversation_id', chat_id::TEXT, true);
    IF public.study_group_details(chat_id)->'join_markers' IS DISTINCT FROM '[]'::JSONB THEN
        RAISE EXCEPTION 'A waiting group should have an empty join timeline.';
    END IF;
    BEGIN
        INSERT INTO public.study_messages (conversation_id, body) VALUES (chat_id, 'should fail');
        RAISE EXCEPTION 'The owner posted to a waiting group.';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b302","role":"authenticated"}';
SELECT public.respond_to_study_group_invite((SELECT invite_id FROM public.my_study_group_invites()), true);

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b301","role":"authenticated"}';
INSERT INTO public.study_messages (conversation_id, body)
VALUES (current_setting('test.study_conversation_id')::BIGINT, 'private early message');
SELECT public.invite_study_group_member(current_setting('test.study_conversation_id')::BIGINT,
    '00000000-0000-4000-8000-00000000b304');

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b303","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_conversation_id')::BIGINT;
BEGIN
    IF EXISTS (SELECT 1 FROM public.study_messages WHERE conversation_id = chat_id)
        OR EXISTS (SELECT 1 FROM public.conversations WHERE id = chat_id)
        OR EXISTS (SELECT 1 FROM public.my_study_conversations() WHERE conversation_id = chat_id)
        OR public.study_group_details(chat_id) IS NOT NULL THEN
        RAISE EXCEPTION 'Pending invitation granted chat access.';
    END IF;
    -- The invitation itself is on the badge until it's answered
    IF public.study_buddy_unread_count() <> 1 THEN
        RAISE EXCEPTION 'A pending invitation was not counted on the badge.';
    END IF;
    IF public.respond_to_study_group_invite((SELECT invite_id FROM public.my_study_group_invites()), true)
        IS DISTINCT FROM 'accepted' THEN
        RAISE EXCEPTION 'The late invite could not be accepted.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.study_messages WHERE conversation_id = chat_id)
        OR NOT EXISTS (
            SELECT 1 FROM public.my_study_conversations()
            -- No last message for them (last_body is study_message_preview()'s "Message deleted" stand-in when
            -- there's none, which the app doesn't show), and never the early message's text
            WHERE conversation_id = chat_id AND last_at IS NULL AND NOT unread
              AND last_body IS DISTINCT FROM 'private early message'
        ) THEN
        RAISE EXCEPTION 'A late joiner could see earlier messages or their preview.';
    END IF;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b304","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_conversation_id')::BIGINT;
    invite BIGINT := (SELECT invite_id FROM public.my_study_group_invites());
    markers JSONB;
BEGIN
    PERFORM public.respond_to_study_group_invite(invite, true);
    PERFORM public.respond_to_study_group_invite(invite, true);
    markers := public.study_group_details(chat_id)->'join_markers';
    IF jsonb_array_length(markers) IS DISTINCT FROM 1
        OR markers->0->>'first_name' IS DISTINCT FROM 'Dee'
        OR markers->0->'is_me' IS DISTINCT FROM 'true'::JSONB
        OR markers->0->'after_position' IS DISTINCT FROM '1'::JSONB
        OR public.study_buddy_unread_count() <> 0 THEN
        RAISE EXCEPTION 'A repeated acceptance or a same-position earlier join leaked into the join timeline.';
    END IF;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b301","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_conversation_id')::BIGINT;
    markers JSONB := public.study_group_details(chat_id)->'join_markers';
BEGIN
    IF jsonb_array_length(markers) IS DISTINCT FROM 3
        OR markers->0->>'first_name' IS DISTINCT FROM 'Bea'
        OR markers->0->'after_position' IS DISTINCT FROM '0'::JSONB
        OR markers->1->>'first_name' IS DISTINCT FROM 'Cy'
        OR markers->1->'after_position' IS DISTINCT FROM '1'::JSONB
        OR markers->2->>'first_name' IS DISTINCT FROM 'Dee'
        OR markers->2->'after_position' IS DISTINCT FROM '1'::JSONB THEN
        RAISE EXCEPTION 'The owner did not receive the three accepted joins in timeline order.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.my_study_conversations()
        WHERE conversation_id = chat_id AND last_body = 'private early message' AND NOT unread
    ) THEN
        RAISE EXCEPTION 'A silent join changed the owner''s inbox preview or unread status.';
    END IF;
END;
$$;

INSERT INTO public.study_messages (conversation_id, body)
VALUES (current_setting('test.study_conversation_id')::BIGINT, 'first later message'),
       (current_setting('test.study_conversation_id')::BIGINT, 'second later message');

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b303","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_conversation_id')::BIGINT;
    seen BIGINT[];
    previous_revision BIGINT := (SELECT revision FROM public.study_conversation_refresh);
BEGIN
    SELECT array_agg(id ORDER BY position) INTO seen FROM public.study_messages WHERE conversation_id = chat_id;
    IF cardinality(seen) <> 2 OR public.study_buddy_unread_count() <> 1 OR NOT EXISTS (
        SELECT 1 FROM public.my_study_conversations()
        WHERE conversation_id = chat_id AND last_body = 'second later message' AND unread
    ) THEN
        RAISE EXCEPTION 'Visible messages did not count as a single unread chat.';
    END IF;

    PERFORM public.mark_study_conversation_read(chat_id, seen[1]);
    IF public.study_buddy_unread_count() <> 1 THEN
        RAISE EXCEPTION 'An older acknowledgement cleared a newer message.';
    END IF;
    PERFORM public.mark_study_conversation_read(chat_id, seen[2]);
    PERFORM public.mark_study_conversation_read(chat_id, seen[1]);
    IF public.study_buddy_unread_count() <> 0 OR NOT EXISTS (
        SELECT 1 FROM public.study_conversation_refresh WHERE user_id = auth.uid() AND revision > previous_revision
    ) OR EXISTS (
        SELECT 1 FROM public.study_conversation_refresh WHERE user_id <> auth.uid()
    ) THEN
        RAISE EXCEPTION 'Read cursor moved backwards or its refresh signal was missing or not private.';
    END IF;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b302","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_conversation_id')::BIGINT;
    previous_revision BIGINT := (SELECT revision FROM public.study_conversation_refresh);
BEGIN
    IF public.study_buddy_unread_count() <> 1 OR (
        SELECT count(*) FROM public.study_messages WHERE conversation_id = chat_id
    ) <> 3 THEN
        RAISE EXCEPTION 'The late joiner changed a different member''s unread state or history.';
    END IF;
    IF NOT public.leave_study_group(chat_id) THEN
        RAISE EXCEPTION 'A current member could not leave.';
    END IF;
    IF public.study_buddy_unread_count() <> 0
        OR EXISTS (SELECT 1 FROM public.study_messages WHERE conversation_id = chat_id)
        OR public.study_group_details(chat_id) IS NOT NULL
        OR NOT EXISTS (SELECT 1 FROM public.study_conversation_refresh WHERE revision > previous_revision) THEN
        RAISE EXCEPTION 'A departed member retained content or did not get a private refresh.';
    END IF;
    BEGIN
        INSERT INTO public.study_messages (conversation_id, body) VALUES (chat_id, 'should fail');
        RAISE EXCEPTION 'A departed member sent a message.';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b301","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_conversation_id')::BIGINT;
BEGIN
    IF public.study_group_details(chat_id)->'join_markers'->0->>'first_name' IS DISTINCT FROM 'Bea' THEN
        RAISE EXCEPTION 'Leaving removed a historical join for a viewer who stayed.';
    END IF;
    PERFORM public.invite_study_group_member(chat_id, '00000000-0000-4000-8000-00000000b302');
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b302","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_conversation_id')::BIGINT;
    markers JSONB;
BEGIN
    PERFORM public.respond_to_study_group_invite((SELECT invite_id FROM public.my_study_group_invites()), true);
    markers := public.study_group_details(chat_id)->'join_markers';
    IF jsonb_array_length(markers) IS DISTINCT FROM 1
        OR markers->0->>'first_name' IS DISTINCT FROM 'Bea'
        OR markers->0->'is_me' IS DISTINCT FROM 'true'::JSONB
        OR markers->0->'after_position' IS DISTINCT FROM '3'::JSONB
        OR EXISTS (SELECT 1 FROM public.study_messages WHERE conversation_id = chat_id) THEN
        RAISE EXCEPTION 'Rejoining did not reset the viewer''s join and message history.';
    END IF;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b305","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_conversation_id')::BIGINT;
BEGIN
    IF EXISTS (SELECT 1 FROM public.study_messages WHERE conversation_id = chat_id)
        OR EXISTS (SELECT 1 FROM public.study_conversation_refresh)
        OR public.study_group_details(chat_id) IS NOT NULL THEN
        RAISE EXCEPTION 'An outsider could read group content or refresh metadata.';
    END IF;
END;
$$;

RESET ROLE;
SELECT 'ALL TESTS PASSED' AS result;
ROLLBACK;
