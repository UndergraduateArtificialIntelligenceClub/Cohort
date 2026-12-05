-- Tests for the classes you share with a study buddy (profile popup):
-- supabase/migrations/20261205130000_mutual_courses.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_mutual_courses.sql`.
--
-- It adds three test users: A and B have an active match, A and C had one that ended. Everything is in one
-- transaction that is rolled back at the end, so nothing is kept. Run the whole file at once; running only part
-- of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-mutual-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-mutual-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000f2', 'test-mutual-c@ualberta.ca', '{"full_name": "Cy Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, ended_at) VALUES
    ('TEST 991', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f1', 'Ada', 'Bea', NULL),
    ('TEST 991', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f2', 'Ada', 'Cy', now());

-- Today in Edmonton is always in this term. A year ago is always in the same term last year.
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text) VALUES
    -- Both, this term: shared
    ('00000000-0000-4000-8000-0000000000f0', 'TEST 991', 'A1', (now() AT TIME ZONE 'America/Edmonton')::date, 'assignment', 'x'),
    ('00000000-0000-4000-8000-0000000000f1', 'TEST 991', 'A1', (now() AT TIME ZONE 'America/Edmonton')::date, 'assignment', 'x'),
    ('00000000-0000-4000-8000-0000000000f0', 'TEST 992', 'Lab 1', (now() AT TIME ZONE 'America/Edmonton')::date, 'lab', 'x'),
    ('00000000-0000-4000-8000-0000000000f1', 'TEST 992', 'Lab 1', (now() AT TIME ZONE 'America/Edmonton')::date, 'lab', 'x'),
    -- Only A: hidden
    ('00000000-0000-4000-8000-0000000000f0', 'TEST 993', 'Quiz 1', (now() AT TIME ZONE 'America/Edmonton')::date, 'quiz', 'x'),
    -- B took it last year: not this term, hidden
    ('00000000-0000-4000-8000-0000000000f0', 'TEST 994', 'Essay', (now() AT TIME ZONE 'America/Edmonton')::date, 'assignment', 'x'),
    ('00000000-0000-4000-8000-0000000000f1', 'TEST 994', 'Essay', (now() AT TIME ZONE 'America/Edmonton')::date - 365, 'assignment', 'x'),
    -- C shares TEST 992, but that chat ended
    ('00000000-0000-4000-8000-0000000000f2', 'TEST 992', 'Lab 1', (now() AT TIME ZONE 'America/Edmonton')::date, 'lab', 'x');

-- Everything below runs as user A
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f0","role":"authenticated"}';

DO $$
DECLARE
    ab BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000f1');
    ac BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000f2');
BEGIN
    IF public.mutual_courses(ab) IS DISTINCT FROM ARRAY['TEST 991', 'TEST 992'] THEN
        RAISE EXCEPTION 'FAIL: A and B should share TEST 991 and TEST 992, got %', public.mutual_courses(ab);
    END IF;
    RAISE NOTICE 'ok: only courses you both have this term, sorted';

    IF public.mutual_courses(ac) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: A can still see shared courses with C after the chat ended';
    END IF;
    RAISE NOTICE 'ok: an ended chat shows nothing';

    IF public.mutual_courses(-1) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: a chat that isn''t mine should return NULL';
    END IF;
    RAISE NOTICE 'ok: someone else''s chat shows nothing';

    -- B sees the same list from their side
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f1","role":"authenticated"}', true);
    IF public.mutual_courses(ab) IS DISTINCT FROM ARRAY['TEST 991', 'TEST 992'] THEN
        RAISE EXCEPTION 'FAIL: B should see the same shared courses, got %', public.mutual_courses(ab);
    END IF;
    RAISE NOTICE 'ok: both sides see the same list';

    -- C isn't in A and B's chat
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f2","role":"authenticated"}', true);
    IF public.mutual_courses(ab) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: C can see A and B''s shared courses';
    END IF;
    RAISE NOTICE 'ok: outsiders see nothing';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
