-- Tests for course links: supabase/migrations/20270116110000_course_links.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_course_links.sql`.
--
-- It adds two test users and three library entries. Everything is in one transaction that is rolled back at the
-- end, so nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000008a0', 'test-courselink-a@ualberta.ca', '{"full_name": "Ana Test"}'),
    ('00000000-0000-4000-8000-0000000008a1', 'test-courselink-b@ualberta.ca', '{"full_name": "Ben Test"}');

-- TEST 903 has two entries (two profs); Ben's is the one more classmates use. TEST 904's dates have all passed.
-- TEST 905 was shared before course links existed (course_links_since()), under the older Terms.
-- updated_at is set by hand so the checks don't depend on the day they're run (the touch trigger only acts on updates).
INSERT INTO public.shared_syllabi (course, instructor, deadlines, uploaded_by, use_count, updated_at) VALUES
    ('TEST 903', 'Dr. Less', jsonb_build_array(
        jsonb_build_object('course', 'TEST 903', 'title', 'Essay', 'date', (CURRENT_DATE + 30)::TEXT, 'category', 'assignment',
                           'source_text', 'Quoted from the syllabus', 'weight', 10)),
     '00000000-0000-4000-8000-0000000008a0', 2, public.course_links_since() + interval '1 day'),
    ('TEST 903', 'Dr. More', jsonb_build_array(
        jsonb_build_object('course', 'TEST 903', 'title', 'Final', 'date', (CURRENT_DATE + 60)::TEXT, 'time', '09:00', 'category', 'final',
                           'source_text', 'Quoted from the syllabus', 'weight', 40),
        jsonb_build_object('course', 'TEST 903', 'title', 'Quiz 1', 'date', (CURRENT_DATE + 20)::TEXT, 'category', 'quiz',
                           'source_text', 'Quoted from the syllabus', 'weight', NULL),
        'not a deadline'),
     '00000000-0000-4000-8000-0000000008a1', 9, public.course_links_since() + interval '1 day'),
    ('TEST 904', NULL, jsonb_build_array(
        jsonb_build_object('course', 'TEST 904', 'title', 'Old', 'date', (CURRENT_DATE - 40)::TEXT, 'category', 'quiz', 'source_text', 'x')),
     '00000000-0000-4000-8000-0000000008a0', 5, public.course_links_since() + interval '1 day'),
    ('TEST 905', NULL, jsonb_build_array(
        jsonb_build_object('course', 'TEST 905', 'title', 'Essay', 'date', (CURRENT_DATE + 30)::TEXT, 'category', 'assignment', 'source_text', 'x')),
     '00000000-0000-4000-8000-0000000008a0', 5, public.course_links_since() - interval '1 day');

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
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

-- Someone who isn't logged in
SET LOCAL ROLE anon;

DO $$
DECLARE
    got JSONB;
BEGIN
    -- Typed loosely, the way it comes out of a link
    got := public.public_course('test903');
    IF got ->> 'course' <> 'TEST 903' OR got ->> 'instructor' <> 'Dr. More' OR (got ->> 'classmates')::INT <> 9 OR (got ->> 'sections')::INT <> 2 THEN
        RAISE EXCEPTION 'FAIL: the most used entry wasn''t the one returned: %', got;
    END IF;
    -- Soonest first, and the entry that isn't a deadline is dropped
    IF jsonb_array_length(got -> 'deadlines') <> 2 OR got #>> '{deadlines,0,title}' <> 'Quiz 1' OR got #>> '{deadlines,1,time}' <> '09:00' THEN
        RAISE EXCEPTION 'FAIL: deadlines: %', got -> 'deadlines';
    END IF;
    -- Never who shared it, and never the syllabus's own words
    IF got::TEXT LIKE '%Quoted%' OR got::TEXT LIKE '%0000008a%' OR got ? 'uploaded_by' OR got #> '{deadlines,0}' ? 'source_text' THEN
        RAISE EXCEPTION 'FAIL: something private came back: %', got;
    END IF;

    IF public.public_course('TEST 904') IS NOT NULL THEN RAISE EXCEPTION 'FAIL: a course whose dates have passed was shown'; END IF;
    IF public.public_course('TEST 905') IS NOT NULL THEN RAISE EXCEPTION 'FAIL: a syllabus shared before course links was shown'; END IF;
    IF public.public_course('TEST 999') IS NOT NULL THEN RAISE EXCEPTION 'FAIL: a course nobody shared returned something'; END IF;
    IF public.public_course('') IS NOT NULL OR public.public_course(NULL) IS NOT NULL OR public.public_course(repeat('A', 80)) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: an empty or oversized course returned something';
    END IF;

    -- The library itself still needs a login
    IF pg_temp.error_of('SELECT count(*) FROM public.shared_syllabi') IS NULL THEN RAISE EXCEPTION 'FAIL: anon can read the library table'; END IF;
END;
$$;

-- Logged in works the same
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    IF public.public_course('TEST 903') ->> 'course' <> 'TEST 903' THEN RAISE EXCEPTION 'FAIL: logged in lookup'; END IF;
END;
$$;
RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
