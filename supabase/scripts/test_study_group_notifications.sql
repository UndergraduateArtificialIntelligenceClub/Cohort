-- Run after the Study Buddy conversation migrations. Fixture data and claims roll back.
BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-013700000001', 'test-group-notify-owner@ualberta.ca'),
    ('00000000-0000-4000-8000-013700000002', 'test-group-notify-recipient@ualberta.ca'),
    ('00000000-0000-4000-8000-013700000003', 'test-group-notify-peer@ualberta.ca'),
    ('00000000-0000-4000-8000-013700000004', 'test-group-notify-admin@ualberta.ca');

DO $$
DECLARE
    owner_id CONSTANT UUID := '00000000-0000-4000-8000-013700000001';
    recipient CONSTANT UUID := '00000000-0000-4000-8000-013700000002';
    peer CONSTANT UUID := '00000000-0000-4000-8000-013700000003';
    admin CONSTANT UUID := '00000000-0000-4000-8000-013700000004';
    evening CONSTANT TIMESTAMPTZ := '2030-03-10 20:00 America/Edmonton';
    pair_id BIGINT;
    pair_chat BIGINT;
    team_pair BIGINT;
    group_a BIGINT;
    group_b BIGINT;
    group_c BIGINT;
    group_d BIGINT;
    invite_id BIGINT;
    badge_before INT;
    -- Invitations expire 7 days from the real clock, so these are today, Edmonton time
    today_night TIMESTAMPTZ := (date_trunc('day', now() AT TIME ZONE 'America/Edmonton') + INTERVAL '1 hour')
        AT TIME ZONE 'America/Edmonton';
    today_evening TIMESTAMPTZ := (date_trunc('day', now() AT TIME ZONE 'America/Edmonton') + INTERVAL '20 hours')
        AT TIME ZONE 'America/Edmonton';
    claims JSONB;
    payload JSONB;
    chat_badge INT;
    counts_before JSONB;
    team_counts_before JSONB;
    counts_after JSONB;
BEGIN
    INSERT INTO public.metrics_admins (user_id) VALUES (admin);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', admin)::text, true);
    counts_before := public.admin_metrics(false)->'study_buddy';
    team_counts_before := public.admin_metrics(true)->'study_buddy';

    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
    VALUES ('TEST 137', recipient, peer, 'Pat', 'Sandy') RETURNING id INTO pair_id;
    SELECT id INTO STRICT pair_chat FROM public.conversations WHERE match_id = pair_id;

    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
    VALUES ('TEST 137', recipient, admin, 'Pat', 'Devon', now(), now()) RETURNING id INTO team_pair;

    INSERT INTO public.conversations (kind, course, owner_id, title, opened_at)
    VALUES ('group', 'TEST 137', owner_id, 'Private title A', now()) RETURNING id INTO group_a;
    INSERT INTO public.conversations (kind, course, owner_id, title, opened_at)
    VALUES ('group', 'TEST 137', owner_id, 'Private title B', now()) RETURNING id INTO group_b;
    INSERT INTO public.conversations (kind, course, owner_id, title, opened_at)
    VALUES ('group', 'TEST 137', owner_id, 'Private title C', now()) RETURNING id INTO group_c;

    INSERT INTO public.conversation_members (
        conversation_id, user_id, joined_at, joined_after_position, read_at, read_message_position
    )
    VALUES (group_a, owner_id, now(), 0, now(), 0), (group_a, recipient, now(), 0, now(), 0),
           (group_a, peer, now(), 0, now(), 0), (group_b, owner_id, now(), 0, now(), 0),
           (group_b, recipient, now(), 0, now(), 0), (group_b, peer, now(), 0, now(), 0),
           (group_c, owner_id, now(), 0, now(), 0), (group_c, peer, now(), 0, now(), 0);

    INSERT INTO public.study_messages (conversation_id, sender, body)
    VALUES (group_a, owner_id, 'Private message 1'), (group_a, owner_id, 'Private message 2'),
           (group_a, peer, 'Private message 3'), (group_b, owner_id, 'Another unread group'),
           (group_c, owner_id, 'History before the recipient joined');
    INSERT INTO public.conversation_members (
        conversation_id, user_id, joined_at, joined_after_position, read_at, read_message_position
    )
    VALUES (group_c, recipient, now(), 1, now(), 1);
    INSERT INTO public.study_messages (conversation_id, sender, body)
    VALUES (group_c, recipient, 'My own message does not cause an alert');

    INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
    VALUES ('https://push.example.com/test-group-notify', recipient, 'k', 'a'),
           ('https://push.example.com/test-group-notify-other-device', recipient, 'k', 'a');
    INSERT INTO public.deadlines (user_id, course, title, date, time, category, source_text)
    VALUES (recipient, 'TEST 137', 'Quiz', '2030-03-11', '09:00', 'quiz', 'fixtures');

    IF EXISTS (
        SELECT 1 FROM public.claim_due_notifications('2030-03-10 01:00 America/Edmonton')
        WHERE user_id = recipient AND kind = 'study_buddy'
    ) THEN
        RAISE EXCEPTION 'FAIL: quiet hours must suppress pair and group alerts';
    END IF;
    IF NOT public.notifications_waiting(evening) THEN
        RAISE EXCEPTION 'FAIL: due chats and deadline were not detected';
    END IF;
    INSERT INTO public.notification_settings (user_id, study_buddy) VALUES (recipient, false);
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications(evening) WHERE user_id = recipient AND kind = 'study_buddy') THEN
        RAISE EXCEPTION 'FAIL: claim ignored disabled chat alerts';
    END IF;

    UPDATE public.notification_settings SET study_buddy = true WHERE user_id = recipient;
    -- Create another due deadline after the earlier claim. It must share the same badge as the chat pushes.
    INSERT INTO public.deadlines (user_id, course, title, date, time, category, source_text)
    VALUES (recipient, 'TEST 137', 'Lab', '2030-03-11', '09:00', 'assignment', 'fixtures');

    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', recipient)::text, true);
    SET LOCAL ROLE authenticated;
    chat_badge := public.study_buddy_unread_count();
    RESET ROLE;
    IF chat_badge IS DISTINCT FROM 3 THEN
        RAISE EXCEPTION 'FAIL: badge %, expected two unread groups and an unopened pair', chat_badge;
    END IF;

    claims := public.claim_due_notifications_json(evening);
    IF (SELECT count(*) FROM jsonb_array_elements(claims) AS c
        WHERE c->>'user_id' = recipient::text AND c->>'kind' = 'study_buddy') <> 3
       OR (SELECT count(*) FROM jsonb_array_elements(claims) AS c
           WHERE c->>'user_id' = recipient::text AND c->>'kind' = 'study_buddy'
             AND c->'data'->>'conversation_kind' = 'group') <> 2 THEN
        RAISE EXCEPTION 'FAIL: expected independent claims for two groups, and one pair';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(claims) AS c
        WHERE c->>'user_id' = recipient::text AND c->>'kind' = 'study_buddy'
          AND c->'data'->>'conversation_kind' = 'group'
          AND c->'data' NOT IN (
              jsonb_build_object('conversation_kind', 'group', 'conversation_id', group_a::text, 'course', 'TEST 137'),
              jsonb_build_object('conversation_kind', 'group', 'conversation_id', group_b::text, 'course', 'TEST 137')
          )
    ) THEN
        RAISE EXCEPTION 'FAIL: group payload had unexpected fields or included hidden activity';
    END IF;
    SELECT c->'data' INTO payload FROM jsonb_array_elements(claims) AS c
    WHERE c->>'user_id' = recipient::text AND c->>'kind' = 'study_buddy'
      AND c->'data'->>'conversation_kind' = 'pair';
    IF payload IS DISTINCT FROM jsonb_build_object(
        'conversation_kind', 'pair', 'conversation_id', pair_chat::text, 'match_id', pair_id,
        'course', 'TEST 137', 'partner_name', 'Sandy', 'new_match', true
    ) THEN
        RAISE EXCEPTION 'FAIL: unopened pair push payload %', payload;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(claims) AS c
        WHERE c->>'user_id' = recipient::text AND c->>'kind' = 'deadlines'
          AND c->'data'->'tomorrow'->0->>'title' = 'Lab'
    ) OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(claims) AS c
        WHERE c->>'user_id' = recipient::text AND c->>'kind' IN ('study_buddy', 'deadlines')
          AND ((c->>'badge')::int IS DISTINCT FROM chat_badge OR jsonb_array_length(c->'subscriptions') <> 2)
    ) THEN
        RAISE EXCEPTION 'FAIL: missing deadline push, incorrect badge, or missing subscriptions';
    END IF;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications(evening) WHERE user_id = recipient AND kind = 'study_buddy') THEN
        RAISE EXCEPTION 'FAIL: repeating a claim sent another alert for the same unread period';
    END IF;

    SET LOCAL ROLE authenticated;
    PERFORM public.mark_study_conversation_read(group_a, (
        SELECT id FROM public.study_messages WHERE conversation_id = group_a AND position = 1
    ));
    RESET ROLE;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications(evening) WHERE user_id = recipient AND kind = 'study_buddy') THEN
        RAISE EXCEPTION 'FAIL: a partial read restarted a continuous unread period';
    END IF;

    SET LOCAL ROLE authenticated;
    PERFORM public.mark_study_conversation_read(group_a, (
        SELECT id FROM public.study_messages WHERE conversation_id = group_a AND position = 3
    ));
    PERFORM public.mark_study_conversation_read(group_b, (
        SELECT id FROM public.study_messages WHERE conversation_id = group_b AND position = 1
    ));
    RESET ROLE;
    INSERT INTO public.study_messages (conversation_id, sender, body)
    VALUES (group_a, owner_id, 'After read'), (group_b, owner_id, 'After read');
    SELECT data INTO payload FROM public.claim_due_notifications(evening + INTERVAL '1 minute')
    WHERE user_id = recipient AND kind = 'study_buddy' AND data->>'conversation_id' = group_a::text;
    IF payload IS NULL THEN
        RAISE EXCEPTION 'FAIL: reading then receiving a new post must start a new alert period';
    END IF;

    SET LOCAL ROLE authenticated;
    PERFORM public.mark_study_conversation_read(group_a, (
        SELECT id FROM public.study_messages WHERE conversation_id = group_a AND position = 4
    ));
    PERFORM public.mark_study_conversation_read(group_b, (
        SELECT id FROM public.study_messages WHERE conversation_id = group_b AND position = 2
    ));
    RESET ROLE;
    INSERT INTO public.study_messages (conversation_id, sender, body)
    VALUES (group_a, owner_id, 'Read before claim'), (group_b, owner_id, 'Leave before claim');
    IF (SELECT count(*) FROM public.pending_study_buddy_alerts(evening) a WHERE a.user_id = recipient) <> 2 THEN
        RAISE EXCEPTION 'FAIL: expected both groups to become due again';
    END IF;
    SET LOCAL ROLE authenticated;
    PERFORM public.mark_study_conversation_read(group_a, (
        SELECT id FROM public.study_messages WHERE conversation_id = group_a AND position = 5
    ));
    PERFORM public.leave_study_group(group_b);
    RESET ROLE;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications(evening) WHERE user_id = recipient AND kind = 'study_buddy') THEN
        RAISE EXCEPTION 'FAIL: a read or departed group produced a stale alert';
    END IF;

    INSERT INTO public.study_messages (conversation_id, sender, body)
    VALUES (group_a, owner_id, 'Block before claim');
    IF NOT EXISTS (
        SELECT 1 FROM public.pending_study_buddy_alerts(evening) a
        WHERE a.user_id = recipient AND a.conversation_id = group_a
    ) THEN
        RAISE EXCEPTION 'FAIL: expected an unread group before block';
    END IF;
    SET LOCAL ROLE authenticated;
    PERFORM public.block_study_group_member(group_a, owner_id);
    RESET ROLE;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications(evening) WHERE user_id = recipient AND kind = 'study_buddy') THEN
        RAISE EXCEPTION 'FAIL: a group produced a stale alert after a block removed the recipient';
    END IF;

    SET LOCAL ROLE authenticated;
    PERFORM public.mark_study_match_read(pair_id);
    RESET ROLE;
    INSERT INTO public.study_messages (match_id, sender, body)
    VALUES (pair_id, recipient, 'Pair participant one'), (pair_id, peer, 'Pair participant two');
    SELECT data INTO payload FROM public.claim_due_notifications(evening)
    WHERE user_id = recipient AND kind = 'study_buddy' AND data->>'conversation_id' = pair_chat::text;
    IF payload->'new_match' IS DISTINCT FROM to_jsonb(false) THEN
        RAISE EXCEPTION 'FAIL: a message in a previously opened pair must send a regular pair alert';
    END IF;

    INSERT INTO public.study_messages (match_id, sender, body, created_at)
    VALUES (pair_id, peer, 'Older than the metrics window', now() - INTERVAL '31 days');
    INSERT INTO public.study_messages (match_id, sender, body)
    VALUES (team_pair, admin, 'Team message');
    INSERT INTO public.study_requests (user_id, course) VALUES (peer, 'TEST 138'), (admin, 'TEST 138');

    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', admin)::text, true);
    SET LOCAL ROLE authenticated;
    counts_after := public.admin_metrics(false)->'study_buddy';
    IF (counts_after->>'matches')::int - (counts_before->>'matches')::int <> 1
       OR (counts_after->>'both_wrote')::int - (counts_before->>'both_wrote')::int <> 1
       OR (counts_after->>'messages')::int - (counts_before->>'messages')::int <> 13
       OR (counts_after->>'waiting')::int - (counts_before->>'waiting')::int <> 1 THEN
        RAISE EXCEPTION 'FAIL: unexpected metrics without the team: % -> %', counts_before, counts_after;
    END IF;

    counts_after := public.admin_metrics(true)->'study_buddy';
    RESET ROLE;
    IF (counts_after->>'matches')::int - (team_counts_before->>'matches')::int <> 2
       OR (counts_after->>'both_wrote')::int - (team_counts_before->>'both_wrote')::int <> 1
       OR (counts_after->>'messages')::int - (team_counts_before->>'messages')::int <> 14
       OR (counts_after->>'waiting')::int - (team_counts_before->>'waiting')::int <> 2 THEN
        RAISE EXCEPTION 'FAIL: unexpected metrics with the team: % -> %', team_counts_before, counts_after;
    END IF;

    -- A group invitation: one push saying who and which course, and it counts on the badge until answered
    badge_before := public.study_buddy_unread_for(recipient);
    INSERT INTO public.conversations (kind, course, owner_id, title)
    VALUES ('group', 'TEST 137', peer, 'Private title D') RETURNING id INTO group_d;
    INSERT INTO public.conversation_members (
        conversation_id, user_id, joined_at, joined_after_position, read_at, read_message_position
    )
    VALUES (group_d, peer, now(), 0, now(), 0);
    INSERT INTO public.study_group_invites (conversation_id, inviter_id, invitee_id)
    VALUES (group_d, peer, recipient) RETURNING id INTO invite_id;
    IF public.study_buddy_unread_for(recipient) IS DISTINCT FROM badge_before + 1 THEN
        RAISE EXCEPTION 'FAIL: an open invitation did not add one to the badge';
    END IF;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications(today_night)
               WHERE user_id = recipient AND data->>'conversation_kind' = 'invite') THEN
        RAISE EXCEPTION 'FAIL: quiet hours must suppress invitation pushes';
    END IF;
    SELECT data INTO payload FROM public.claim_due_notifications(today_evening)
    WHERE user_id = recipient AND kind = 'study_buddy' AND data->>'conversation_kind' = 'invite';
    IF payload IS DISTINCT FROM jsonb_build_object(
        'conversation_kind', 'invite', 'conversation_id', group_d::text, 'invite_id', invite_id::text,
        'course', 'TEST 137', 'inviter_name', 'Classmate'
    ) THEN
        RAISE EXCEPTION 'FAIL: invitation push payload %', payload;
    END IF;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications(today_evening)
               WHERE user_id = recipient AND data->>'conversation_kind' = 'invite') THEN
        RAISE EXCEPTION 'FAIL: an invitation was pushed twice';
    END IF;
    UPDATE public.study_group_invites SET status = 'declined', decided_at = now() WHERE id = invite_id;
    IF public.study_buddy_unread_for(recipient) IS DISTINCT FROM badge_before THEN
        RAISE EXCEPTION 'FAIL: an answered invitation stayed on the badge';
    END IF;

    IF has_function_privilege('authenticated', 'public.pending_study_buddy_alerts(timestamptz)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.pending_study_group_invite_alerts(timestamptz)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.open_study_group_invites_for(uuid)', 'EXECUTE')
       OR has_table_privilege('authenticated', 'public.study_group_invite_alerts', 'SELECT')
       OR has_function_privilege('authenticated', 'public.claim_due_notifications(timestamptz)', 'EXECUTE')
       OR has_table_privilege('authenticated', 'public.study_conversation_alerts', 'SELECT')
       OR NOT has_function_privilege('service_role', 'public.claim_due_notifications_json(timestamptz)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: alert RPC or claim table permissions changed unexpectedly';
    END IF;
END
$$;

SELECT 'ALL TESTS PASSED' AS result;
ROLLBACK;
