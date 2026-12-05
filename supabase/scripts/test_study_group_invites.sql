-- Run after the conversation migrations. All fixtures roll back.
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-00000000b201', 'test-invites-a@ualberta.ca', '{"full_name":"Ada Owner"}'),
    ('00000000-0000-4000-8000-00000000b202', 'test-invites-b@ualberta.ca', '{"full_name":"Bea Member"}'),
    ('00000000-0000-4000-8000-00000000b203', 'test-invites-c@ualberta.ca', '{"full_name":"Cy Member"}'),
    ('00000000-0000-4000-8000-00000000b204', 'test-invites-d@ualberta.ca', '{"full_name":"Dee Member"}'),
    ('00000000-0000-4000-8000-00000000b205', 'test-invites-e@ualberta.ca', '{"full_name":"Eli Member"}'),
    ('00000000-0000-4000-8000-00000000b206', 'test-invites-f@ualberta.ca', '{"full_name":"Fran Member"}'),
    ('00000000-0000-4000-8000-00000000b207', 'test-invites-g@ualberta.ca', '{"full_name":"Gus Member"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
SELECT 'TEST 911', '00000000-0000-4000-8000-00000000b201', id, 'Ada',
       public.study_buddy_first_name(raw_user_meta_data)
FROM auth.users WHERE email LIKE 'test-invites-%' AND email <> 'test-invites-a@ualberta.ca';

INSERT INTO public.study_blocks (blocker, blocked) VALUES
    ('00000000-0000-4000-8000-00000000b203', '00000000-0000-4000-8000-00000000b204');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b201","role":"authenticated"}';

DO $$
DECLARE
    invited UUID[] := ARRAY[
        '00000000-0000-4000-8000-00000000b202', '00000000-0000-4000-8000-00000000b203',
        '00000000-0000-4000-8000-00000000b204', '00000000-0000-4000-8000-00000000b205',
        '00000000-0000-4000-8000-00000000b206'
    ]::UUID[];
    extra UUID := '00000000-0000-4000-8000-00000000b207';
    request_id UUID := '00000000-0000-4000-8000-00000000b211';
    invalid_invites UUID[];
    chat_id BIGINT;
    invite_id BIGINT;
BEGIN
    FOR invalid_invites IN
        SELECT ARRAY[invited[1]]
        UNION ALL SELECT ARRAY[invited[1], invited[1], invited[2]]
        UNION ALL SELECT invited || extra
    LOOP
        BEGIN
            PERFORM public.create_study_group('TEST 911', NULL, invalid_invites, request_id);
            RAISE EXCEPTION 'Invalid group invitation list was accepted.';
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM <> 'Choose two to five distinct study buddies.' THEN
                RAISE;
            END IF;
        END;
    END LOOP;

    BEGIN
        PERFORM public.create_study_group('TEST 912', NULL, invited, request_id);
        RAISE EXCEPTION 'Invitees in another course were accepted.';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Every invitee must be one of your eligible study buddies in this course.' THEN
            RAISE;
        END IF;
    END;

    chat_id := public.create_study_group('test911', '  ', invited, request_id);
    IF chat_id IS DISTINCT FROM public.create_study_group('test911', NULL, invited, request_id) OR (
        SELECT count(*) FROM public.my_study_conversations() WHERE kind = 'group'
    ) <> 1 THEN
        RAISE EXCEPTION 'Group creation retry duplicated the group.';
    END IF;
    IF public.study_group_details(chat_id)->>'available_seats' <> '0' OR NOT EXISTS (
        SELECT 1 FROM public.my_study_conversations()
        WHERE conversation_id = chat_id AND opened_at IS NULL AND NOT can_send AND label = 'TEST 911 study group'
    ) THEN
        RAISE EXCEPTION 'The owner did not receive a full waiting group with a course fallback label.';
    END IF;
    BEGIN
        PERFORM public.invite_study_group_member(chat_id, extra);
        RAISE EXCEPTION 'An invitation exceeded the six reserved seats.';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'This study group is full.' THEN
            RAISE;
        END IF;
    END;

    SELECT (entry->>'invite_id')::BIGINT INTO invite_id
    FROM jsonb_array_elements(public.study_group_details(chat_id)->'invites') AS entry
    WHERE (entry->>'invitee_id')::UUID = invited[4];
    IF public.revoke_study_group_invite(invite_id) IS DISTINCT FROM 'revoked'
        OR public.revoke_study_group_invite(invite_id) IS DISTINCT FROM 'revoked' THEN
        RAISE EXCEPTION 'Revocation was not idempotent.';
    END IF;

    invite_id := public.invite_study_group_member(chat_id, extra);
    IF invite_id IS DISTINCT FROM public.invite_study_group_member(chat_id, extra) THEN
        RAISE EXCEPTION 'A repeated invite created a second seat.';
    END IF;
    PERFORM set_config('test.study_group_id', chat_id::TEXT, true);
    PERFORM set_config('test.study_invite_expiry_id', invite_id::TEXT, true);
END;
$$;

RESET ROLE;
UPDATE public.study_group_invites SET expires_at = statement_timestamp()
WHERE id = current_setting('test.study_invite_expiry_id')::BIGINT;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b207","role":"authenticated"}';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.my_study_group_invites())
        OR public.respond_to_study_group_invite(current_setting('test.study_invite_expiry_id')::BIGINT, true)
            IS DISTINCT FROM 'expired' THEN
        RAISE EXCEPTION 'An expired reservation could still be accepted.';
    END IF;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b202","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_group_id')::BIGINT;
    invite_id BIGINT := (SELECT invite.invite_id FROM public.my_study_group_invites() invite);
BEGIN
    IF public.study_group_details(chat_id) IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM public.my_study_group_invites() WHERE inviter_name = 'Ada'
    ) THEN
        RAISE EXCEPTION 'Invitee metadata was missing or included access to the group.';
    END IF;
    IF public.respond_to_study_group_invite(invite_id, true) IS DISTINCT FROM 'accepted'
        OR public.respond_to_study_group_invite(invite_id, false) IS DISTINCT FROM 'accepted' THEN
        RAISE EXCEPTION 'Acceptance did not return its terminal result on retry.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.my_study_conversations() WHERE conversation_id = chat_id AND can_send) THEN
        RAISE EXCEPTION 'Acceptance did not open the group or return its terminal result on retry.';
    END IF;
    BEGIN
        PERFORM public.rename_study_group(chat_id, 'should fail');
        RAISE EXCEPTION 'A non-owner renamed the group.';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Only the group owner can rename the group.' THEN
            RAISE;
        END IF;
    END;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b203","role":"authenticated"}';

DO $$
BEGIN
    IF public.respond_to_study_group_invite((SELECT invite_id FROM public.my_study_group_invites()), true)
        IS DISTINCT FROM 'accepted' THEN
        RAISE EXCEPTION 'An eligible invite was not accepted.';
    END IF;
END;
$$;

RESET ROLE;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.study_group_invites
        WHERE conversation_id = current_setting('test.study_group_id')::BIGINT
          AND invitee_id = '00000000-0000-4000-8000-00000000b204' AND status = 'ineligible'
    ) THEN
        RAISE EXCEPTION 'A third-party invitation could have reunited a blocked pair.';
    END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000b201","role":"authenticated"}';

DO $$
DECLARE
    chat_id BIGINT := current_setting('test.study_group_id')::BIGINT;
BEGIN
    IF public.rename_study_group(chat_id, '  Review  ') IS DISTINCT FROM 'Review' THEN
        RAISE EXCEPTION 'Renaming did not return the normalized label.';
    END IF;
    PERFORM public.invite_study_group_member(chat_id, '00000000-0000-4000-8000-00000000b206');
    IF NOT public.leave_study_group(chat_id) THEN
        RAISE EXCEPTION 'Owner departure did not succeed.';
    END IF;
    IF public.study_group_details(chat_id) IS NOT NULL THEN
        RAISE EXCEPTION 'Leaving did not immediately remove the owner from the group.';
    END IF;
END;
$$;

RESET ROLE;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.conversations
        WHERE id = current_setting('test.study_group_id')::BIGINT AND owner_id = '00000000-0000-4000-8000-00000000b202'
    ) OR EXISTS (
        SELECT 1 FROM public.study_group_invites
        WHERE conversation_id = current_setting('test.study_group_id')::BIGINT AND status = 'pending'
    ) THEN
        RAISE EXCEPTION 'Owner departure did not transfer to the earliest join or revoke outgoing invitations.';
    END IF;
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;
ROLLBACK;
