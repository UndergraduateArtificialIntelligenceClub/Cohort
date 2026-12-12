-- remove_study_group_member() (20270106100000_remove_group_member.sql): only the owner removes, never themselves,
-- and someone removed loses the group and its messages straight away. All fixtures roll back.
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-00000000c301', 'test-remove-a@ualberta.ca', '{"full_name":"Ada Owner"}'),
    ('00000000-0000-4000-8000-00000000c302', 'test-remove-b@ualberta.ca', '{"full_name":"Bea Member"}'),
    ('00000000-0000-4000-8000-00000000c303', 'test-remove-c@ualberta.ca', '{"full_name":"Cy Member"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
SELECT 'TEST 921', '00000000-0000-4000-8000-00000000c301', id, 'Ada',
       public.study_buddy_first_name(raw_user_meta_data)
FROM auth.users WHERE email IN ('test-remove-b@ualberta.ca', 'test-remove-c@ualberta.ca');

SET LOCAL ROLE authenticated;

-- Ada starts a group with Bea and Cy
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000c301","role":"authenticated"}';
DO $$
DECLARE
    chat_id BIGINT;
BEGIN
    chat_id := public.create_study_group('TEST 921', NULL, ARRAY[
        '00000000-0000-4000-8000-00000000c302', '00000000-0000-4000-8000-00000000c303'
    ]::UUID[], '00000000-0000-4000-8000-00000000c311');
    PERFORM set_config('test.remove_group_id', chat_id::TEXT, true);
END;
$$;

-- Both accept
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000c302","role":"authenticated"}';
SELECT public.respond_to_study_group_invite((SELECT invite_id FROM public.my_study_group_invites()), true);
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000c303","role":"authenticated"}';
SELECT public.respond_to_study_group_invite((SELECT invite_id FROM public.my_study_group_invites()), true);

-- Cy isn't the owner: can't remove anyone
DO $$
BEGIN
    PERFORM public.remove_study_group_member(current_setting('test.remove_group_id')::BIGINT,
        '00000000-0000-4000-8000-00000000c302');
    RAISE EXCEPTION 'A member who is not the owner removed someone.';
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Only the group owner can remove members.' THEN
        RAISE;
    END IF;
END;
$$;

-- Ada says something, then removes Bea, not herself
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000c301","role":"authenticated"}';
DO $$
DECLARE
    chat_id BIGINT := current_setting('test.remove_group_id')::BIGINT;
BEGIN
    INSERT INTO public.study_messages (conversation_id, body) VALUES (chat_id, 'Before Bea was removed');

    BEGIN
        PERFORM public.remove_study_group_member(chat_id, '00000000-0000-4000-8000-00000000c301');
        RAISE EXCEPTION 'The owner removed themselves.';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Use Leave group to leave it yourself.' THEN
            RAISE;
        END IF;
    END;

    IF public.remove_study_group_member(chat_id, '00000000-0000-4000-8000-00000000c302') IS NOT TRUE THEN
        RAISE EXCEPTION 'Removing a member did not say it worked.';
    END IF;
    IF public.remove_study_group_member(chat_id, '00000000-0000-4000-8000-00000000c302') IS NOT FALSE THEN
        RAISE EXCEPTION 'Removing someone already gone was not a harmless no.';
    END IF;

    IF jsonb_array_length(public.study_group_details(chat_id)->'members') <> 2
        OR (public.study_group_details(chat_id)->>'owner_id')::UUID <> '00000000-0000-4000-8000-00000000c301' THEN
        RAISE EXCEPTION 'The group did not keep Ada as owner with Cy.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.my_study_conversations() WHERE conversation_id = chat_id AND can_send) THEN
        RAISE EXCEPTION 'Ada and Cy could no longer talk after the removal.';
    END IF;
END;
$$;

-- Bea has lost the group and everything in it
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000c302","role":"authenticated"}';
DO $$
DECLARE
    chat_id BIGINT := current_setting('test.remove_group_id')::BIGINT;
BEGIN
    IF public.study_group_details(chat_id) IS NOT NULL
        OR EXISTS (SELECT 1 FROM public.my_study_conversations() WHERE conversation_id = chat_id) THEN
        RAISE EXCEPTION 'A removed member still had the group.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.study_messages WHERE conversation_id = chat_id) THEN
        RAISE EXCEPTION 'A removed member could still read the group''s messages.';
    END IF;
    BEGIN
        INSERT INTO public.study_messages (conversation_id, body) VALUES (chat_id, 'Still here?');
        RAISE EXCEPTION 'A removed member could still post.';
    EXCEPTION WHEN insufficient_privilege OR raise_exception OR check_violation THEN
        IF SQLERRM = 'A removed member could still post.' THEN
            RAISE;
        END IF;
    END;
END;
$$;

-- Cy still sees the message, and Ada can invite Bea back into the freed seat
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000c303","role":"authenticated"}';
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.study_messages
        WHERE conversation_id = current_setting('test.remove_group_id')::BIGINT AND body = 'Before Bea was removed'
    ) THEN
        RAISE EXCEPTION 'Removing Bea hid the chat from Cy.';
    END IF;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000c301","role":"authenticated"}';
DO $$
BEGIN
    IF public.invite_study_group_member(current_setting('test.remove_group_id')::BIGINT,
        '00000000-0000-4000-8000-00000000c302') IS NULL THEN
        RAISE EXCEPTION 'The owner could not invite a removed member back.';
    END IF;
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;
ROLLBACK;
