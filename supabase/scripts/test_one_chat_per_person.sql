-- Tests for one chat per person in study buddy matching: supabase/migrations/20261214120000_one_chat_per_person.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_one_chat_per_person.sql`.
--
-- Ada and Bea are already buddies in TEST 991, and Ada and Dan are friends. All four (with Cy) are in TEST 992 and
-- press "Find a buddy" there. Everything is in one transaction that is rolled back at the end, so nothing is kept.
-- Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000005a0', 'test-onechat-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000005a1', 'test-onechat-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000005a2', 'test-onechat-c@ualberta.ca', '{"full_name": "Cy Test"}'),
    ('00000000-0000-4000-8000-0000000005a3', 'test-onechat-d@ualberta.ca', '{"full_name": "Dan Test"}');

INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
SELECT id, 'TEST 992', 'Lab 1', '2030-03-11', 'lab', 's'
FROM auth.users WHERE email LIKE 'test-onechat-%@ualberta.ca';

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
    ('TEST 991', '00000000-0000-4000-8000-0000000005a0', '00000000-0000-4000-8000-0000000005a1', 'Ada', 'Bea'),
    (NULL, '00000000-0000-4000-8000-0000000005a0', '00000000-0000-4000-8000-0000000005a3', 'Ada', 'Dan');

-- "Find a buddy" in TEST 992 as one of them. Returns the other person in the new match, or null if now waiting.
CREATE FUNCTION pg_temp.find_as(p_user UUID) RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
    m public.study_matches;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    m := public.find_study_buddy('TEST 992');
    IF m.id IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN CASE WHEN m.user_a = p_user THEN m.user_b ELSE m.user_a END;
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a UUID := '00000000-0000-4000-8000-0000000005a0';
    b UUID := '00000000-0000-4000-8000-0000000005a1';
BEGIN
    IF pg_temp.find_as(b) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: Bea should be waiting, nobody else is looking yet';
    END IF;
    IF pg_temp.find_as(a) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: Ada was matched with Bea in TEST 992, but they already chat in TEST 991';
    END IF;
    RAISE NOTICE 'ok: no second chat with a buddy from another course';
END;
$$;

-- Bea has waited longest, so a new person gets her
RESET ROLE;
UPDATE public.study_requests SET created_at = now() - INTERVAL '1 hour'
WHERE user_id = '00000000-0000-4000-8000-0000000005a1' AND course = 'TEST 992';
SET LOCAL ROLE authenticated;

DO $$
BEGIN
    IF pg_temp.find_as('00000000-0000-4000-8000-0000000005a2') IS DISTINCT FROM '00000000-0000-4000-8000-0000000005a1' THEN
        RAISE EXCEPTION 'FAIL: Cy should be matched with Bea, who waited longest';
    END IF;
    -- Only Ada is waiting now, and Dan is her friend
    IF pg_temp.find_as('00000000-0000-4000-8000-0000000005a3') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: Dan was matched with Ada, but they''re already friends';
    END IF;
    RAISE NOTICE 'ok: no course chat with a friend, and others still match';
END;
$$;

-- Ada and Dan stop being friends: only active chats count, so they can match in the course now
RESET ROLE;
UPDATE public.study_matches SET ended_at = now()
WHERE course IS NULL AND user_a = '00000000-0000-4000-8000-0000000005a0' AND user_b = '00000000-0000-4000-8000-0000000005a3';
SET LOCAL ROLE authenticated;

DO $$
BEGIN
    IF pg_temp.find_as('00000000-0000-4000-8000-0000000005a3') IS DISTINCT FROM '00000000-0000-4000-8000-0000000005a0' THEN
        RAISE EXCEPTION 'FAIL: Dan should be matched with Ada once their friend chat has ended';
    END IF;
    RAISE NOTICE 'ok: an ended chat doesn''t count';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
