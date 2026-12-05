-- Run after the group chat migrations using a database admin connection.
-- The fixtures, reports and account deletions are rolled back.
BEGIN;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-000000000a10';
    b CONSTANT UUID := '00000000-0000-4000-8000-000000000a11';
    c CONSTANT UUID := '00000000-0000-4000-8000-000000000a12';
    d CONSTANT UUID := '00000000-0000-4000-8000-000000000a13';
    course CONSTANT TEXT := 'TEST 984';
    ab BIGINT;
    ab_other_course BIGINT;
    ad BIGINT;
    group_one BIGINT;
    group_two BIGINT;
    unmatch_group BIGINT;
    pending_group BIGINT;
    last_member_group BIGINT;
    last_member_message BIGINT;
    invite_to_a BIGINT;
    invite_to_b BIGINT;
    invite_to_c BIGINT;
    unmatch_group_invite_to_c BIGINT;
    hidden_message BIGINT;
    first_message BIGINT;
    fourth_message BIGINT;
    evidence JSONB;
BEGIN
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
        (a, 'group-moderation-a@ualberta.ca', '{"full_name":"Ada Group"}'),
        (b, 'group-moderation-b@ualberta.ca', '{"full_name":"Bea Group"}'),
        (c, 'group-moderation-c@ualberta.ca', '{"full_name":"Cy Group"}'),
        (d, 'group-moderation-d@ualberta.ca', '{"full_name":"Dee Group"}');

    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
        (course, a, b, 'Ada', 'Bea') RETURNING id INTO ab;
    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
        (course, a, c, 'Ada', 'Cy'), (course, a, d, 'Ada', 'Dee'),
        (course, b, c, 'Bea', 'Cy'), (course, b, d, 'Bea', 'Dee');
    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
        ('TEST 985', a, b, 'Ada', 'Bea') RETURNING id INTO ab_other_course;
    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
        ('TEST 985', a, d, 'Ada', 'Dee') RETURNING id INTO ad;

    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.save_bio('Biology and design.');
    group_one := public.create_study_group(course, 'Group one', ARRAY[a, c, d], gen_random_uuid());
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
    group_two := public.create_study_group(course, 'Group two', ARRAY[b, c, d], gen_random_uuid());
    unmatch_group := public.create_study_group(course, 'Waiting for a match', ARRAY[b, c, d], gen_random_uuid());
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', c, 'role', 'authenticated')::text, true);
    pending_group := public.create_study_group(course, 'Pending seats', ARRAY[a, b], gen_random_uuid());
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', d, 'role', 'authenticated')::text, true);
    PERFORM public.save_bio('Keeps a lab notebook.');
    last_member_group := public.create_study_group(course, 'Last member', ARRAY[a, b], gen_random_uuid());
    INSERT INTO public.study_messages (match_id, body) VALUES (ad, 'Pair transcript');

    RESET ROLE;
    SELECT id INTO STRICT invite_to_c FROM public.study_group_invites
    WHERE conversation_id = group_one AND invitee_id = c;
    SELECT id INTO STRICT invite_to_a FROM public.study_group_invites
    WHERE conversation_id = group_one AND invitee_id = a;
    SELECT id INTO STRICT invite_to_b FROM public.study_group_invites
    WHERE conversation_id = group_two AND invitee_id = b;

    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', c, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(invite_to_c, true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(invite_to_b, true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (group_one, 'Before Ada joined')
    RETURNING id INTO hidden_message;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(invite_to_a, true);

    RESET ROLE;
    SELECT id INTO STRICT invite_to_c FROM public.study_group_invites
    WHERE conversation_id = group_two AND invitee_id = c;
    SELECT id INTO STRICT unmatch_group_invite_to_c FROM public.study_group_invites
    WHERE conversation_id = unmatch_group AND invitee_id = c;
    SELECT id INTO STRICT invite_to_b FROM public.study_group_invites
    WHERE conversation_id = last_member_group AND invitee_id = b;

    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', c, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(invite_to_c, true);
    PERFORM public.respond_to_study_group_invite(unmatch_group_invite_to_c, true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(invite_to_b, true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (group_one, 'One') RETURNING id INTO first_message;
    INSERT INTO public.study_messages (conversation_id, body) VALUES (group_one, 'Two');
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', c, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (group_one, 'Three');
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (group_one, 'Four') RETURNING id INTO fourth_message;
    INSERT INTO public.study_messages (conversation_id, body) VALUES (group_one, 'Five');
    INSERT INTO public.study_messages (conversation_id, body) VALUES (group_one, 'Six');
    INSERT INTO public.study_messages (conversation_id, body) VALUES (group_one, 'Seven');
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', d, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (last_member_group, 'Delete this with the room')
    RETURNING id INTO last_member_message;

    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
    PERFORM public.end_study_match(ab);
    BEGIN
        PERFORM public.report_study_group_message(group_one, hidden_message, 'Hidden target');
        RAISE EXCEPTION 'FAIL: a late joiner reported an invisible message';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'That message was not found.' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.report_study_group_message(group_two, first_message, 'Wrong room');
        RAISE EXCEPTION 'FAIL: a report used a message from another group';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'That message was not found.' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.report_study_group_message(group_one, first_message, '  ');
        RAISE EXCEPTION 'FAIL: a blank report reason was accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Say what happened first.' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.block_study_group_member(group_one, d);
        RAISE EXCEPTION 'FAIL: a pending invitee was blockable as a member';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'That group member was not found.' THEN RAISE; END IF;
    END;
    PERFORM public.report_study_group_message(group_one, first_message, 'First report');
    PERFORM public.report_study_group_message(group_one, first_message, 'Updated first report', false);

    IF has_table_privilege(current_user, 'public.study_buddy_reports', 'SELECT')
       OR has_function_privilege(current_user, 'public.block_study_account(uuid,uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: moderation evidence or the internal block helper was exposed';
    END IF;

    RESET ROLE;
    IF (SELECT status FROM public.study_group_invites WHERE conversation_id = unmatch_group AND invitee_id = b)
        IS DISTINCT FROM 'ineligible' THEN
        RAISE EXCEPTION 'FAIL: unmatch did not invalidate a pending same-course invitation';
    END IF;
    IF (SELECT count(*) FROM public.conversation_members
        WHERE conversation_id IN (group_one, group_two) AND user_id IN (a, b) AND left_at IS NULL) <> 4
       OR EXISTS (SELECT 1 FROM public.study_blocks WHERE blocker = a AND blocked = b) THEN
        RAISE EXCEPTION 'FAIL: unmatch or a report without blocking changed group membership or blocked';
    END IF;

    SELECT messages INTO STRICT evidence FROM public.study_buddy_reports
    WHERE conversation_id = group_one AND message_id = first_message AND reported_by = a
      AND reported_user = b AND reported_email = 'group-moderation-b@ualberta.ca' AND reported_name = 'Bea'
      AND reported_bio = 'Biology and design.' AND reason = 'Updated first report';
    IF (SELECT array_agg(item->>'body' ORDER BY ordinal)
        FROM jsonb_array_elements(evidence) WITH ORDINALITY AS messages(item, ordinal))
        IS DISTINCT FROM ARRAY['One', 'Two', 'Three'] THEN
        RAISE EXCEPTION 'FAIL: report evidence crossed the join boundary or included too much later text: %', evidence;
    END IF;

    SET LOCAL ROLE authenticated;
    PERFORM public.report_study_group_message(group_one, fourth_message, 'Report and block', true);
    IF NOT EXISTS (SELECT 1 FROM public.my_study_blocks() WHERE user_id = b AND name = 'Bea' AND reported) THEN
        RAISE EXCEPTION 'FAIL: the reporter cannot see the block they created';
    END IF;
    RESET ROLE;

    SELECT messages INTO STRICT evidence FROM public.study_buddy_reports
    WHERE conversation_id = group_one AND message_id = fourth_message AND reported_by = a
      AND reason = 'Report and block';
    IF (SELECT array_agg(item->>'body' ORDER BY ordinal)
        FROM jsonb_array_elements(evidence) WITH ORDINALITY AS messages(item, ordinal))
        IS DISTINCT FROM ARRAY['Two', 'Three', 'Four', 'Five', 'Six'] THEN
        RAISE EXCEPTION 'FAIL: report and block did not save a chronological window before the block: %', evidence;
    END IF;
    IF EXISTS (SELECT 1 FROM public.conversation_members
               WHERE conversation_id IN (group_one, group_two) AND user_id = a AND left_at IS NULL)
       OR (SELECT count(*) FROM public.conversation_members
           WHERE conversation_id IN (group_one, group_two) AND user_id IN (b, c) AND left_at IS NULL) <> 4 THEN
        RAISE EXCEPTION 'FAIL: report and block did not remove only the blocker from every shared group';
    END IF;
    IF (SELECT owner_id FROM public.conversations WHERE id = group_two) IS DISTINCT FROM b
       OR (SELECT status FROM public.study_group_invites WHERE conversation_id = group_two AND invitee_id = d)
           IS DISTINCT FROM 'revoked'
       OR (SELECT ended_at FROM public.study_matches WHERE id = ab_other_course) IS NULL THEN
        RAISE EXCEPTION 'FAIL: block did not transfer ownership, cancel outgoing invites or end the other pair';
    END IF;
    IF (SELECT status FROM public.study_group_invites WHERE conversation_id = pending_group AND invitee_id = a)
           IS DISTINCT FROM 'ineligible'
       OR (SELECT status FROM public.study_group_invites WHERE conversation_id = pending_group AND invitee_id = b)
           IS DISTINCT FROM 'pending' THEN
        RAISE EXCEPTION 'FAIL: the block released the wrong invitation from a third-party owner';
    END IF;

    SET LOCAL ROLE authenticated;
    PERFORM public.unblock_study_buddy(b);
    PERFORM public.report_study_buddy(ad, 'Original legacy pair report');
    PERFORM public.report_study_buddy(ad, 'Updated legacy pair report');
    RESET ROLE;
    IF EXISTS (SELECT 1 FROM public.conversation_members
               WHERE conversation_id IN (group_one, group_two) AND user_id = a AND left_at IS NULL)
       OR EXISTS (SELECT 1 FROM public.study_blocks WHERE blocker = a AND blocked = b) THEN
        RAISE EXCEPTION 'FAIL: unblock failed or restored a membership';
    END IF;
    IF (SELECT count(*) FROM public.study_buddy_reports WHERE match_id = ad AND reported_by = a) <> 1
       OR NOT EXISTS (
           SELECT 1 FROM public.study_buddy_reports report JOIN public.conversations room ON room.id = report.conversation_id
           WHERE report.match_id = ad AND room.match_id = ad AND report.message_id IS NULL
             AND report.reported_bio = 'Keeps a lab notebook.' AND report.reason = 'Updated legacy pair report'
             AND report.messages->0->>'body' = 'Pair transcript'
       ) OR NOT EXISTS (SELECT 1 FROM public.study_blocks WHERE blocker = a AND blocked = d) THEN
        RAISE EXCEPTION 'FAIL: legacy pair report lost deduplication, bio, transcript or blocking';
    END IF;

    -- The auth admin endpoint hard-deletes auth.users. Exercise the same database trigger and cascades here.
    DELETE FROM auth.users WHERE id = b;
    IF (SELECT count(*) FROM public.conversations WHERE id IN (group_one, group_two) AND owner_id = c) <> 2
       OR EXISTS (SELECT 1 FROM public.study_group_invites
                  WHERE conversation_id = group_one AND invitee_id = d AND status = 'pending')
       OR EXISTS (SELECT 1 FROM public.study_messages WHERE id IN (first_message, fourth_message))
       OR (SELECT count(*) FROM public.study_buddy_reports WHERE conversation_id = group_one AND reported_by = a) <> 2 THEN
        RAISE EXCEPTION 'FAIL: owner deletion did not transfer groups, cancel invites, clean messages or retain evidence';
    END IF;

    DELETE FROM auth.users WHERE id = d;
    IF EXISTS (SELECT 1 FROM public.conversations WHERE id = last_member_group)
       OR EXISTS (SELECT 1 FROM public.conversation_members WHERE conversation_id = last_member_group)
       OR EXISTS (SELECT 1 FROM public.study_group_invites WHERE conversation_id = last_member_group)
       OR EXISTS (SELECT 1 FROM public.study_messages WHERE id = last_member_message)
       OR NOT EXISTS (SELECT 1 FROM public.study_buddy_reports WHERE match_id = ad) THEN
        RAISE EXCEPTION 'FAIL: last-member deletion left group data or erased a filed report';
    END IF;

    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', c, 'role', 'authenticated')::text, true);
    PERFORM public.block_study_group_member(unmatch_group, a);
    RESET ROLE;
    IF NOT EXISTS (SELECT 1 FROM public.study_blocks WHERE blocker = c AND blocked = a)
       OR EXISTS (SELECT 1 FROM public.conversation_members
                  WHERE conversation_id = unmatch_group AND user_id = c AND left_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.conversation_members
                      WHERE conversation_id = unmatch_group AND user_id = a AND left_at IS NULL) THEN
        RAISE EXCEPTION 'FAIL: direct group block did not remove only the blocker';
    END IF;
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;
ROLLBACK;
