-- Tests for up to 5 study buddies per course and 3 new ones per day:
-- supabase/migrations/20261129120000_multiple_study_buddies.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_multiple_study_buddies.sql`.
--
-- It adds test users in a made-up course, gives user A two buddies from earlier in the week, and then has A
-- click "Find a buddy" until each limit stops them. Everything is in one transaction that is rolled back at
-- the end, so nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

-- A is the one searching. B1-B4 are waiting in the queue, B5 and B6 are A's buddies from earlier in the
-- week, and X is someone B1 is already chatting with.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-buddy-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-buddy-b1@ualberta.ca', '{"full_name": "Bea One"}'),
    ('00000000-0000-4000-8000-0000000000f2', 'test-buddy-b2@ualberta.ca', '{"full_name": "Bo Two"}'),
    ('00000000-0000-4000-8000-0000000000f3', 'test-buddy-b3@ualberta.ca', '{"full_name": "Bel Three"}'),
    ('00000000-0000-4000-8000-0000000000f4', 'test-buddy-b4@ualberta.ca', '{"full_name": "Bix Four"}'),
    ('00000000-0000-4000-8000-0000000000f5', 'test-buddy-b5@ualberta.ca', '{"full_name": "Bly Five"}'),
    ('00000000-0000-4000-8000-0000000000f6', 'test-buddy-b6@ualberta.ca', '{"full_name": "Bru Six"}'),
    ('00000000-0000-4000-8000-0000000000f9', 'test-buddy-x@ualberta.ca', '{"full_name": "Xan Other"}');

-- Everyone but X is in the course, with a deadline far in the future
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
SELECT id, 'TEST 999', 'Lab 1', '2030-03-11', 'lab', 's'
FROM auth.users
WHERE id::text LIKE '00000000-0000-4000-8000-0000000000f%' AND id <> '00000000-0000-4000-8000-0000000000f9';

-- Two buddies A found 3 days ago. Still active, so they count toward 5 but not toward today's 3.
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, created_at) VALUES
    ('TEST 999', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f5', 'Ada', 'Bly', now() - INTERVAL '3 days'),
    ('TEST 999', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f6', 'Ada', 'Bru', now() - INTERVAL '3 days');

-- B1 has waited longest but already has 5 buddies in the course, so A should skip them
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
SELECT 'TEST 999', '00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f9', 'Bea', 'Xan'
FROM generate_series(1, 5);

INSERT INTO public.study_requests (user_id, course, created_at) VALUES
    ('00000000-0000-4000-8000-0000000000f1', 'TEST 999', now() - INTERVAL '4 hours'),
    ('00000000-0000-4000-8000-0000000000f2', 'TEST 999', now() - INTERVAL '3 hours'),
    ('00000000-0000-4000-8000-0000000000f3', 'TEST 999', now() - INTERVAL '2 hours'),
    ('00000000-0000-4000-8000-0000000000f4', 'TEST 999', now() - INTERVAL '1 hour');

-- Everything below runs as user A, the way the app does
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-0000000000f0';
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f0","role":"authenticated"}';

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000f0';
    expected CONSTANT UUID[] := ARRAY[
        '00000000-0000-4000-8000-0000000000f2',
        '00000000-0000-4000-8000-0000000000f3',
        '00000000-0000-4000-8000-0000000000f4'
    ]::UUID[];
    m public.study_matches;
    last_match BIGINT;
    msg TEXT;
BEGIN
    -- Three finds in a row: B2, B3, B4 in queue order, skipping B1 who is full
    FOR i IN 1 .. 3 LOOP
        m := public.find_study_buddy('test 999');
        IF m.id IS NULL THEN
            RAISE EXCEPTION 'FAIL: find % made no match', i;
        END IF;
        IF m.user_a <> a OR m.user_b <> expected[i] THEN
            RAISE EXCEPTION 'FAIL: find % paired A with %, expected %', i, m.user_b, expected[i];
        END IF;
        last_match := m.id;
    END LOOP;
    RAISE NOTICE 'ok: three buddies found in queue order, full person skipped, older matches not counted today';

    IF (SELECT count(*) FROM public.study_matches WHERE course = 'TEST 999' AND ended_at IS NULL AND a IN (user_a, user_b)) <> 5 THEN
        RAISE EXCEPTION 'FAIL: A should have 5 active buddies';
    END IF;

    -- 5 active: the course limit stops the next find
    msg := NULL;
    BEGIN
        PERFORM public.find_study_buddy('TEST 999');
    EXCEPTION WHEN raise_exception THEN
        msg := SQLERRM;
    END;
    IF msg IS NULL OR msg NOT LIKE '%the most for one course%' THEN
        RAISE EXCEPTION 'FAIL: a 6th buddy was allowed (got %)', coalesce(msg, 'no error');
    END IF;
    RAISE NOTICE 'ok: 5 active buddies is the most';

    -- Unmatching frees a place, but A has still started 3 today, so the daily limit stops them
    PERFORM public.end_study_match(last_match);
    msg := NULL;
    BEGIN
        PERFORM public.find_study_buddy('TEST 999');
    EXCEPTION WHEN raise_exception THEN
        msg := SQLERRM;
    END;
    IF msg IS NULL OR msg NOT LIKE '%the most for one day%' THEN
        RAISE EXCEPTION 'FAIL: a 4th new buddy today was allowed (got %)', coalesce(msg, 'no error');
    END IF;
    RAISE NOTICE 'ok: 3 new buddies a day is the most, and unmatching doesn''t reset it';

    -- Being stopped doesn't put A in the queue
    IF EXISTS (SELECT 1 FROM public.study_requests WHERE user_id = a) THEN
        RAISE EXCEPTION 'FAIL: A was added to the queue after hitting a limit';
    END IF;
    RAISE NOTICE 'ok: no queue entry after a limit';
END $$;

-- A can only see their own queue entry, so the rest of the queue is checked as the admin
RESET ROLE;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.study_requests WHERE course = 'TEST 999' AND user_id = '00000000-0000-4000-8000-0000000000f1') THEN
        RAISE EXCEPTION 'FAIL: B1 should still be waiting';
    END IF;
    IF (SELECT count(*) FROM public.study_requests WHERE course = 'TEST 999') <> 1 THEN
        RAISE EXCEPTION 'FAIL: B2-B4 should have left the queue when paired';
    END IF;
    RAISE NOTICE 'ok: queue is right afterwards';
END $$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
