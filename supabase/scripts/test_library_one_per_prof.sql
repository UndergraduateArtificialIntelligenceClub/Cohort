-- Tests for one course library entry per course and prof (#66): supabase/migrations/20261130120000_library_one_per_prof.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_library_one_per_prof.sql`.
--
-- It adds three test users who share the same made-up course (CMPUT 999) through share_syllabus, the way the
-- Upload page does, and checks that the same prof ends up as one entry. Everything is in one transaction
-- that is rolled back at the end, so nothing is kept. Run the whole file at once; running only part of it
-- may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-0000000000e1', 'test-library-a@ualberta.ca'),
    ('00000000-0000-4000-8000-0000000000e2', 'test-library-b@ualberta.ca'),
    ('00000000-0000-4000-8000-0000000000e3', 'test-library-c@ualberta.ca');

-- Switches which test user is logged in, the way the app's login token does
CREATE FUNCTION pg_temp.login(p_user UUID) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
END;
$$;

-- Everything below runs as a logged in user, the way the app does
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000e1';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000000e2';
    c CONSTANT UUID := '00000000-0000-4000-8000-0000000000e3';
    one CONSTANT JSONB := '[{"course":"CMPUT 999","title":"Lab 1","date":"2099-01-10","category":"lab"}]';
    two CONSTANT JSONB := '[{"course":"CMPUT 999","title":"Lab 1","date":"2099-01-10","category":"lab"},
                            {"course":"CMPUT 999","title":"Final","date":"2099-04-20","category":"exam"}]';
    got TEXT;
    n INT;
    failed BOOLEAN;
BEGIN
    -- The prof name rule
    IF public.normalize_instructor('Dr. Rob  Hackman') <> 'rob hackman'
       OR public.normalize_instructor('PROF. ROB HACKMAN') <> 'rob hackman'
       OR public.normalize_instructor('Dr.') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: normalize_instructor doesn''t match "Dr. Rob  Hackman" to "rob hackman"';
    END IF;
    RAISE NOTICE 'ok: prof names match ignoring case, spacing and titles';

    -- A shares first and owns the entry
    PERFORM pg_temp.login(a);
    got := public.share_syllabus('cmput999', 'Dr. Rob Hackman', one);
    IF got <> 'shared' THEN RAISE EXCEPTION 'FAIL: first share returned %, expected shared', got; END IF;
    RAISE NOTICE 'ok: the first upload of a course and prof is shared';

    -- B uploads the same course and prof, spelled a bit differently: no second entry, B counts as a use
    PERFORM pg_temp.login(b);
    got := public.share_syllabus('CMPUT 999', 'rob hackman', one);
    IF got <> 'used' THEN RAISE EXCEPTION 'FAIL: same course and prof returned %, expected used', got; END IF;
    SELECT count(*) INTO n FROM public.shared_syllabi WHERE course = 'CMPUT 999';
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL: same course and prof left % entries, expected 1', n; END IF;
    SELECT use_count INTO n FROM public.shared_syllabi WHERE course = 'CMPUT 999';
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL: use_count is % after B''s upload, expected 1', n; END IF;
    RAISE NOTICE 'ok: a second upload of the same course and prof counts as a use, not a copy';

    -- B uploading it again doesn't count twice
    got := public.share_syllabus('CMPUT 999', 'Rob Hackman', one);
    SELECT use_count INTO n FROM public.shared_syllabi WHERE course = 'CMPUT 999';
    IF got <> 'used' OR n <> 1 THEN RAISE EXCEPTION 'FAIL: B uploading again gave % with use_count %', got, n; END IF;
    RAISE NOTICE 'ok: uploading again doesn''t count twice';

    -- Going around share_syllabus doesn't get a copy in either
    failed := false;
    BEGIN
        INSERT INTO public.shared_syllabi (course, instructor, deadlines) VALUES ('CMPUT 999', 'ROB HACKMAN', one);
    EXCEPTION WHEN unique_violation THEN
        failed := true;
    END;
    IF NOT failed THEN RAISE EXCEPTION 'FAIL: a direct insert added a second CMPUT 999 / Rob Hackman entry'; END IF;
    RAISE NOTICE 'ok: the unique index refuses a direct duplicate insert';

    -- A re-uploading their own course still replaces their copy
    PERFORM pg_temp.login(a);
    got := public.share_syllabus('CMPUT 999', 'Dr. Rob Hackman', two);
    SELECT jsonb_array_length(deadlines) INTO n FROM public.shared_syllabi WHERE course = 'CMPUT 999';
    IF got <> 'shared' OR n <> 2 THEN RAISE EXCEPTION 'FAIL: the owner re-sharing gave % with % deadlines', got, n; END IF;
    RAISE NOTICE 'ok: the owner can update their entry';

    -- No prof name: can't be matched, so each person keeps their own entry
    PERFORM pg_temp.login(c);
    got := public.share_syllabus('CMPUT 999', NULL, one);
    IF got <> 'shared' THEN RAISE EXCEPTION 'FAIL: C with no prof returned %, expected shared', got; END IF;
    PERFORM pg_temp.login(b);
    got := public.share_syllabus('CMPUT 999', '  ', one);
    IF got <> 'shared' THEN RAISE EXCEPTION 'FAIL: B with a blank prof returned %, expected shared', got; END IF;
    SELECT count(*) INTO n FROM public.shared_syllabi WHERE course = 'CMPUT 999';
    IF n <> 3 THEN RAISE EXCEPTION 'FAIL: % entries after two uploads with no prof, expected 3', n; END IF;
    RAISE NOTICE 'ok: uploads with no prof name stay separate';

    -- ("C's entries" and "B's entries" below are asked through my_library_entries(): since
    -- 20261204110000_library_privacy.sql the app can't read uploaded_by.)
    -- A different prof is a different section, so a separate entry. C's no-prof copy is replaced by it.
    PERFORM pg_temp.login(c);
    got := public.share_syllabus('CMPUT 999', 'Jane Doe', one);
    SELECT count(*) INTO n FROM public.shared_syllabi WHERE course = 'CMPUT 999' AND id IN (SELECT public.my_library_entries());
    IF got <> 'shared' OR n <> 1 THEN RAISE EXCEPTION 'FAIL: C sharing another prof gave % with % entries of C''s', got, n; END IF;
    RAISE NOTICE 'ok: a different prof gets its own entry';

    -- B now matches A's entry: B's no-prof copy of the course goes, and B is still only counted once
    PERFORM pg_temp.login(b);
    got := public.share_syllabus('CMPUT 999', 'Rob Hackman', one);
    SELECT count(*) INTO n FROM public.shared_syllabi WHERE course = 'CMPUT 999' AND id IN (SELECT public.my_library_entries());
    IF got <> 'used' OR n <> 0 THEN RAISE EXCEPTION 'FAIL: B matching A''s entry gave % and left % entries of B''s', got, n; END IF;
    RAISE NOTICE 'ok: matching someone''s entry replaces your own older copy of the course';
END $$;
RESET ROLE;

-- Logged out visitors can't share
SET LOCAL ROLE anon;
DO $$
DECLARE
    failed BOOLEAN := false;
BEGIN
    BEGIN
        PERFORM public.share_syllabus('CMPUT 999', 'Rob Hackman', '[]'::jsonb);
    EXCEPTION WHEN insufficient_privilege THEN
        failed := true;
    END;
    IF NOT failed THEN RAISE EXCEPTION 'FAIL: a logged out visitor could call share_syllabus'; END IF;
    RAISE NOTICE 'ok: logged out visitors can''t call share_syllabus';
END $$;
RESET ROLE;

-- The SQL Editor doesn't show NOTICEs, only the last result. This line is only reached if no check failed.
SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
