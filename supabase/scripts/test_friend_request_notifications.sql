-- Tests for friend request pushes: supabase/migrations/20261214130000_friend_request_notifications.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_friend_request_notifications.sql`.
--
-- Ada and Bea are study buddies and Bea has notifications on. Ada presses Add as friend. Everything is in one
-- transaction that is rolled back at the end, so nothing is kept (claiming marks other people's notifications as
-- sent too, but that's rolled back as well). Run the whole file at once; running only part of it may skip the
-- ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000006a0', 'test-friendpush-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000006a1', 'test-friendpush-b@ualberta.ca', '{"full_name": "Bea Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES ('TEST 990', '00000000-0000-4000-8000-0000000006a0', '00000000-0000-4000-8000-0000000006a1', 'Ada', 'Bea', now(), now());

INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
VALUES ('https://push.example.test/friendpush-b', '00000000-0000-4000-8000-0000000006a1', 'x', 'y');

SELECT set_config('test.match', (
    SELECT id::text FROM public.study_matches WHERE user_a = '00000000-0000-4000-8000-0000000006a0'
), true);
-- Noon in Edmonton, outside quiet hours
SELECT set_config('test.noon', (
    (date_trunc('day', now() AT TIME ZONE 'America/Edmonton') + INTERVAL '12 hours') AT TIME ZONE 'America/Edmonton'
)::text, true);

CREATE FUNCTION pg_temp.act_as(p_user UUID)
RETURNS void
LANGUAGE sql
AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- Friend request pushes claimed for Bea at noon
CREATE FUNCTION pg_temp.claimed_for_bea()
RETURNS SETOF JSONB
LANGUAGE sql
AS $$
    SELECT c.data FROM public.claim_due_notifications(current_setting('test.noon')::timestamptz) c
    WHERE c.user_id = '00000000-0000-4000-8000-0000000006a1'
      AND c.kind = 'study_buddy'
      AND c.data ->> 'conversation_kind' = 'friend_request';
$$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-0000000006a0');
SELECT public.befriend_study_buddy(current_setting('test.match')::bigint);
RESET ROLE;

DO $$
DECLARE
    pushes JSONB[];
    noon TIMESTAMPTZ := current_setting('test.noon')::timestamptz;
BEGIN
    IF NOT public.notifications_waiting(noon) THEN
        RAISE EXCEPTION 'FAIL: a friend request should count as something to send';
    END IF;
    -- Not during quiet hours
    IF EXISTS (SELECT 1 FROM public.pending_friend_request_alerts(noon - INTERVAL '10 hours') p
               WHERE p.user_id = '00000000-0000-4000-8000-0000000006a1') THEN
        RAISE EXCEPTION 'FAIL: no friend request push at 2am';
    END IF;

    pushes := ARRAY(SELECT pg_temp.claimed_for_bea());
    IF cardinality(pushes) <> 1
       OR pushes[1] ->> 'partner_name' <> 'Ada'
       OR pushes[1] ->> 'course' <> 'TEST 990'
       OR (pushes[1] ->> 'match_id')::bigint <> current_setting('test.match')::bigint THEN
        RAISE EXCEPTION 'FAIL: Bea should get one push saying Ada asked, in TEST 990, got %', pushes;
    END IF;
    -- Ada asked, so Ada gets nothing
    IF EXISTS (SELECT 1 FROM public.pending_friend_request_alerts(noon) p
               WHERE p.user_id = '00000000-0000-4000-8000-0000000006a0') THEN
        RAISE EXCEPTION 'FAIL: the person who asked shouldn''t get a push';
    END IF;
    IF EXISTS (SELECT pg_temp.claimed_for_bea()) THEN
        RAISE EXCEPTION 'FAIL: the same request was pushed twice';
    END IF;
    RAISE NOTICE 'ok: one push for a request';
END;
$$;

-- Asking, cancelling and asking again doesn't push again
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-0000000006a0');
SELECT public.cancel_study_friend_request(current_setting('test.match')::bigint);
SELECT public.befriend_study_buddy(current_setting('test.match')::bigint);
RESET ROLE;

DO $$
BEGIN
    IF EXISTS (SELECT pg_temp.claimed_for_bea()) THEN
        RAISE EXCEPTION 'FAIL: asking again after cancelling pushed again';
    END IF;
    RAISE NOTICE 'ok: no second push after cancelling and asking again';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
