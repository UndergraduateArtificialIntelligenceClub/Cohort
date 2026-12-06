-- Tests for friends and invite links: supabase/migrations/20261211100000_friends.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_friends.sql`.
--
-- It adds eight test users (Ada, Bea, Cy, Eve, Fay, Gus, Hal, Ivy). Everything is in one transaction that is
-- rolled back at the end, so nothing is kept. Run the whole file at once; running only part of it may skip the
-- ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000001a0', 'test-friend-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000001a1', 'test-friend-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000001a2', 'test-friend-c@ualberta.ca', '{"full_name": "Cy Test"}'),
    ('00000000-0000-4000-8000-0000000001a3', 'test-friend-e@ualberta.ca', '{"full_name": "Eve Test"}'),
    ('00000000-0000-4000-8000-0000000001a4', 'test-friend-f@ualberta.ca', '{"full_name": "Fay Test"}'),
    ('00000000-0000-4000-8000-0000000001a5', 'test-friend-g@ualberta.ca', '{"full_name": "Gus Test"}'),
    ('00000000-0000-4000-8000-0000000001a6', 'test-friend-h@ualberta.ca', '{"full_name": "Hal Test"}'),
    ('00000000-0000-4000-8000-0000000001a7', 'test-friend-i@ualberta.ca', '{"full_name": "Ivy Test"}');

-- Ada and Fay are already study buddies in a course
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
VALUES ('TEST 995', '00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-0000000001a4', 'Ada', 'Fay');

-- Ada has notifications on, for the push check
INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
VALUES ('https://push.example.test/friends-a', '00000000-0000-4000-8000-0000000001a0', 'x', 'y');

-- Acts as one of the test users for auth.uid()
CREATE FUNCTION pg_temp.act_as(p_user UUID)
RETURNS void
LANGUAGE sql
AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- The error a call raises, or null
CREATE FUNCTION pg_temp.error_of(p_sql TEXT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLERRM;
END;
$$;

SET LOCAL ROLE authenticated;

-- ===== Making a link, previewing it, accepting it =====
DO $$
DECLARE
    a UUID := '00000000-0000-4000-8000-0000000001a0';
    b UUID := '00000000-0000-4000-8000-0000000001a1';
    first_code TEXT;
    code TEXT;
    chat BIGINT;
    r RECORD;
BEGIN
    PERFORM pg_temp.act_as(a);
    PERFORM public.save_avatar('🦊', 3, NULL);
    first_code := public.my_friend_link();
    IF first_code !~ '^[2-9A-HJ-NP-Z]{10}$' THEN
        RAISE EXCEPTION 'FAIL: a code should be 10 characters without 0, O, 1 or I, got %', first_code;
    END IF;
    IF public.my_friend_link() <> first_code THEN
        RAISE EXCEPTION 'FAIL: asking again should give the same link';
    END IF;
    code := public.my_friend_link(true);
    IF code = first_code THEN
        RAISE EXCEPTION 'FAIL: a new link should have a new code';
    END IF;
    RAISE NOTICE 'ok: one link per person, and a new one replaces it';

    SELECT * INTO r FROM public.friend_link_preview(code);
    IF r.status <> 'mine' OR r.first_name IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: my own link should say mine, got %', row_to_json(r);
    END IF;
    IF pg_temp.error_of(format('SELECT public.accept_friend_link(%L)', code)) <> 'That''s your own link. Send it to a friend.' THEN
        RAISE EXCEPTION 'FAIL: accepting my own link should be refused';
    END IF;
    RAISE NOTICE 'ok: your own link';

    PERFORM pg_temp.act_as(b);
    SELECT * INTO r FROM public.friend_link_preview(first_code);
    IF r.status <> 'gone' OR r.first_name IS NOT NULL OR r.emoji IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: a replaced link should be off and show nobody, got %', row_to_json(r);
    END IF;
    IF pg_temp.error_of(format('SELECT public.accept_friend_link(%L)', first_code))
        <> 'This invite link doesn''t work anymore. Ask your friend for a new one.' THEN
        RAISE EXCEPTION 'FAIL: a replaced link should not connect';
    END IF;
    RAISE NOTICE 'ok: making a new link turns the old one off';

    -- Typed or pasted with spaces and in lower case still works
    SELECT * INTO r FROM public.friend_link_preview(' ' || lower(code) || ' ');
    IF r.status <> 'ok' OR r.first_name <> 'Ada' OR r.emoji <> '🦊' OR r.color <> 3 OR r.conversation_id IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: the preview should show Ada and her picture, got %', row_to_json(r);
    END IF;
    RAISE NOTICE 'ok: the preview shows the first name and picture';

    chat := public.accept_friend_link(code);
    SELECT kind, course INTO r FROM public.conversations WHERE id = chat;
    IF r.kind <> 'pair' OR r.course IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: a friend chat should be a pair chat with no course, got %', row_to_json(r);
    END IF;
    SELECT * INTO r FROM public.my_study_conversations() c WHERE c.conversation_id = chat;
    IF r.label <> 'Ada' OR r.unread OR NOT r.can_send OR r.course IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: Bea''s inbox should show Ada, read and open, got %', row_to_json(r);
    END IF;
    IF public.accept_friend_link(code) <> chat THEN
        RAISE EXCEPTION 'FAIL: accepting twice should open the same chat';
    END IF;
    SELECT * INTO r FROM public.friend_link_preview(code);
    IF r.status <> 'already' OR r.conversation_id <> chat THEN
        RAISE EXCEPTION 'FAIL: the preview should point at the chat we have, got %', row_to_json(r);
    END IF;
    IF (SELECT count(*) FROM public.study_matches WHERE course IS NULL) <> 1 THEN
        RAISE EXCEPTION 'FAIL: Bea should see exactly one friend chat';
    END IF;
    RAISE NOTICE 'ok: accepting starts one friend chat';

    IF (SELECT emoji FROM public.study_buddy_avatars() WHERE match_id = (SELECT match_id FROM public.conversations WHERE id = chat))
        IS DISTINCT FROM '🦊' THEN
        RAISE EXCEPTION 'FAIL: a friend should see the picture in the chat';
    END IF;
    RAISE NOTICE 'ok: friends see each other''s picture';

    INSERT INTO public.study_messages (conversation_id, body) VALUES (chat, 'Hi Ada');
    RAISE NOTICE 'ok: friends can send messages';

    PERFORM set_config('test.code', code, true);
    PERFORM set_config('test.chat', chat::text, true);
END;
$$;

-- What Ada sees, and the push she gets
DO $$
DECLARE
    chat BIGINT := current_setting('test.chat')::bigint;
    r RECORD;
BEGIN
    PERFORM pg_temp.act_as('00000000-0000-4000-8000-0000000001a0');
    SELECT * INTO r FROM public.my_study_conversations() c WHERE c.conversation_id = chat;
    IF r.label <> 'Bea' OR NOT r.unread THEN
        RAISE EXCEPTION 'FAIL: Ada''s inbox should show Bea, unread, got %', row_to_json(r);
    END IF;
    IF public.study_buddy_unread_count() < 1 THEN
        RAISE EXCEPTION 'FAIL: the new friend should count on Ada''s badge';
    END IF;
    IF public.mutual_courses((SELECT match_id FROM public.conversations WHERE id = chat)) IS DISTINCT FROM '{}'::text[] THEN
        RAISE EXCEPTION 'FAIL: mutual courses should work in a friend chat (none shared here)';
    END IF;
    RAISE NOTICE 'ok: the inviter sees the new friend as unread';
END;
$$;

RESET ROLE;

DO $$
DECLARE
    r RECORD;
BEGIN
    -- At noon in Edmonton, outside quiet hours
    SELECT * INTO r FROM public.pending_study_buddy_alerts(
        (date_trunc('day', now() AT TIME ZONE 'America/Edmonton') + INTERVAL '12 hours') AT TIME ZONE 'America/Edmonton'
    ) alert
    WHERE alert.user_id = '00000000-0000-4000-8000-0000000001a0'
      AND alert.conversation_id = current_setting('test.chat')::bigint;
    IF NOT FOUND OR r.course IS NOT NULL OR r.partner_name <> 'Bea' OR NOT r.new_match THEN
        RAISE EXCEPTION 'FAIL: Ada should get a new friend push with no course, got %', row_to_json(r);
    END IF;
    RAISE NOTICE 'ok: the inviter gets a push';

    BEGIN
        INSERT INTO public.conversations (kind, course, owner_id)
        VALUES ('group', NULL, '00000000-0000-4000-8000-0000000001a0');
        RAISE EXCEPTION 'FAIL: a group with no course was saved';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'ok: a group still needs a course';
    END;
END;
$$;

SET LOCAL ROLE authenticated;

-- ===== Removing, blocking, reporting, and course buddies =====
DO $$
DECLARE
    a UUID := '00000000-0000-4000-8000-0000000001a0';
    b UUID := '00000000-0000-4000-8000-0000000001a1';
    c UUID := '00000000-0000-4000-8000-0000000001a2';
    e UUID := '00000000-0000-4000-8000-0000000001a3';
    f UUID := '00000000-0000-4000-8000-0000000001a4';
    code TEXT := current_setting('test.code');
    chat BIGINT := current_setting('test.chat')::bigint;
    new_code TEXT;
    new_chat BIGINT;
    r RECORD;
BEGIN
    -- Bea removes Ada: the same link can't bring her back, a new one can
    PERFORM pg_temp.act_as(b);
    PERFORM public.end_study_match((SELECT match_id FROM public.conversations WHERE id = chat));
    IF EXISTS (SELECT 1 FROM public.my_study_conversations() x WHERE x.conversation_id = chat) THEN
        RAISE EXCEPTION 'FAIL: a removed friend should leave the inbox';
    END IF;
    IF (SELECT status FROM public.friend_link_preview(code)) <> 'gone' THEN
        RAISE EXCEPTION 'FAIL: the old link should not work after the friend chat ended';
    END IF;
    IF pg_temp.error_of(format('SELECT public.accept_friend_link(%L)', code))
        <> 'This invite link doesn''t work anymore. Ask your friend for a new one.' THEN
        RAISE EXCEPTION 'FAIL: the old link reconnected a removed friend';
    END IF;
    PERFORM pg_temp.act_as(a);
    new_code := public.my_friend_link(true);
    PERFORM pg_temp.act_as(b);
    new_chat := public.accept_friend_link(new_code);
    IF new_chat IS NULL OR new_chat = chat THEN
        RAISE EXCEPTION 'FAIL: a new link should start a new chat';
    END IF;
    RAISE NOTICE 'ok: removing a friend needs a new link to reconnect';

    -- Ada blocks Cy: Cy's chat ends and her link stops working for him, without saying why
    PERFORM pg_temp.act_as(c);
    new_chat := public.accept_friend_link(new_code);
    PERFORM pg_temp.act_as(a);
    PERFORM public.block_study_buddy((SELECT match_id FROM public.conversations WHERE id = new_chat));
    PERFORM pg_temp.act_as(c);
    SELECT * INTO r FROM public.friend_link_preview(new_code);
    IF r.status <> 'gone' OR r.first_name IS NOT NULL OR r.photo IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: a blocked person should see nothing, got %', row_to_json(r);
    END IF;
    IF pg_temp.error_of(format('SELECT public.accept_friend_link(%L)', new_code))
        <> 'This invite link doesn''t work anymore. Ask your friend for a new one.' THEN
        RAISE EXCEPTION 'FAIL: a blocked person connected';
    END IF;
    IF EXISTS (SELECT 1 FROM public.my_study_conversations() x WHERE x.conversation_id = new_chat) THEN
        RAISE EXCEPTION 'FAIL: blocking should end the friend chat';
    END IF;
    RAISE NOTICE 'ok: block ends a friend chat and the link';

    -- Ada reports Eve
    PERFORM pg_temp.act_as(e);
    new_chat := public.accept_friend_link(new_code);
    PERFORM pg_temp.act_as(a);
    PERFORM public.report_study_buddy((SELECT match_id FROM public.conversations WHERE id = new_chat), 'Rude');
    RAISE NOTICE 'ok: a friend can be reported';

    -- Fay is already Ada's study buddy in TEST 995: the link opens that chat instead of a second one
    PERFORM pg_temp.act_as(f);
    SELECT * INTO r FROM public.friend_link_preview(new_code);
    IF r.status <> 'already' OR r.first_name <> 'Ada' THEN
        RAISE EXCEPTION 'FAIL: a course buddy should be pointed at their chat, got %', row_to_json(r);
    END IF;
    IF public.accept_friend_link(new_code) <> r.conversation_id
        OR (SELECT course FROM public.conversations WHERE id = r.conversation_id) <> 'TEST 995' THEN
        RAISE EXCEPTION 'FAIL: accepting should open the course chat';
    END IF;
    IF (SELECT count(*) FROM public.study_matches WHERE ended_at IS NULL) <> 1 THEN
        RAISE EXCEPTION 'FAIL: Fay and Ada should still have only one chat';
    END IF;
    RAISE NOTICE 'ok: course buddies keep their one chat';
END;
$$;

RESET ROLE;

DO $$
DECLARE
    r RECORD;
BEGIN
    SELECT * INTO r FROM public.study_buddy_reports WHERE reported_user = '00000000-0000-4000-8000-0000000001a3';
    IF NOT FOUND OR r.course IS NOT NULL OR r.reported_name <> 'Eve' THEN
        RAISE EXCEPTION 'FAIL: the report about Eve should be saved with no course, got %', row_to_json(r);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.study_blocks
                   WHERE blocker = '00000000-0000-4000-8000-0000000001a0' AND blocked = '00000000-0000-4000-8000-0000000001a3') THEN
        RAISE EXCEPTION 'FAIL: reporting should block';
    END IF;
    RAISE NOTICE 'ok: the report was saved';
END;
$$;

-- ===== The friend limit, tried with a limit of 1 =====
CREATE OR REPLACE FUNCTION public.max_friends()
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT 1;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    f UUID := '00000000-0000-4000-8000-0000000001a4';
    g UUID := '00000000-0000-4000-8000-0000000001a5';
    h UUID := '00000000-0000-4000-8000-0000000001a6';
    i UUID := '00000000-0000-4000-8000-0000000001a7';
    g_code TEXT;
    h_code TEXT;
BEGIN
    PERFORM pg_temp.act_as(g);
    g_code := public.my_friend_link();
    PERFORM pg_temp.act_as(h);
    h_code := public.my_friend_link();

    -- Fay's course chat with Ada doesn't count, so she can add Gus
    PERFORM pg_temp.act_as(f);
    PERFORM public.accept_friend_link(g_code);
    RAISE NOTICE 'ok: course study buddies don''t count toward the limit';

    IF (SELECT status FROM public.friend_link_preview(h_code)) <> 'you_full' THEN
        RAISE EXCEPTION 'FAIL: Fay is at the limit';
    END IF;
    IF pg_temp.error_of(format('SELECT public.accept_friend_link(%L)', h_code)) NOT LIKE 'You have 1 friends, the most at once.%' THEN
        RAISE EXCEPTION 'FAIL: Fay went past the limit';
    END IF;

    PERFORM pg_temp.act_as(i);
    IF (SELECT status FROM public.friend_link_preview(g_code)) <> 'they_full' THEN
        RAISE EXCEPTION 'FAIL: Gus is at the limit';
    END IF;
    IF pg_temp.error_of(format('SELECT public.accept_friend_link(%L)', g_code)) NOT LIKE 'Your friend has 1 friends%' THEN
        RAISE EXCEPTION 'FAIL: Ivy went past Gus''s limit';
    END IF;
    RAISE NOTICE 'ok: the friend limit holds on both sides';

    -- Nobody can read the links table directly
    BEGIN
        PERFORM 1 FROM public.friend_links;
        RAISE EXCEPTION 'FAIL: the links table can be read';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: codes can''t be listed';
    END;
END;
$$;

RESET ROLE;
SET LOCAL ROLE anon;

DO $$
BEGIN
    PERFORM public.friend_link_preview('ABCDEFGHJK');
    RAISE EXCEPTION 'FAIL: a logged-out visitor can look up a link';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok: only logged-in accounts can look up a link';
END;
$$;

RESET ROLE;

-- ===== Admin metrics count friends apart from study buddy matches =====
INSERT INTO public.metrics_admins (user_id) VALUES ('00000000-0000-4000-8000-0000000001a7');
SELECT set_config('test.matches', (
    SELECT count(*)::text FROM public.study_matches WHERE course IS NOT NULL AND created_at >= now() - INTERVAL '30 days'
), true);
SELECT set_config('test.friends', (
    SELECT count(*)::text FROM public.study_matches WHERE course IS NULL AND created_at >= now() - INTERVAL '30 days'
), true);

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    metrics JSONB;
BEGIN
    PERFORM pg_temp.act_as('00000000-0000-4000-8000-0000000001a7');
    metrics := public.admin_metrics(true) -> 'study_buddy';
    -- Bea x2, Cy, Eve and Fay with Gus
    IF (metrics ->> 'friends')::int <> current_setting('test.friends')::int OR (metrics ->> 'friends')::int < 5 THEN
        RAISE EXCEPTION 'FAIL: friends should be counted, got %', metrics;
    END IF;
    IF (metrics ->> 'matches')::int <> current_setting('test.matches')::int THEN
        RAISE EXCEPTION 'FAIL: matches should leave out friend chats, got %', metrics;
    END IF;
    RAISE NOTICE 'ok: admin metrics';
END;
$$;

RESET ROLE;

-- ===== Deleting an account deletes its link =====
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-0000000001a0';
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.friend_links WHERE user_id = '00000000-0000-4000-8000-0000000001a0') THEN
        RAISE EXCEPTION 'FAIL: a deleted account''s link is still there';
    END IF;
    RAISE NOTICE 'ok: deleting an account deletes its link';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
