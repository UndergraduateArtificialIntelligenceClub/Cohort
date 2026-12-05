-- Tests for undated items in the course library (bug 44): supabase/migrations/20261209110000_library_undated.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_library_undated.sql`.
--
-- Two test users share and use a made-up course (CMPUT 999) through share_syllabus, the way the Upload page
-- does, and it checks that the items with no date are kept and can be read back, without touching anything that
-- works on the library's dates. Everything is in one transaction that is rolled back at the end, so nothing is
-- kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-0000000004a1', 'test-undated-a@ualberta.ca'),
    ('00000000-0000-4000-8000-0000000004a2', 'test-undated-b@ualberta.ca');

-- Switches which test user is logged in, the way the app's login token does
CREATE FUNCTION pg_temp.login(p_user UUID) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
END;
$$;

-- Only one share_syllabus, so the API never has to pick between two
DO $$
DECLARE
    n INT;
BEGIN
    SELECT count(*) INTO n FROM pg_proc WHERE oid::regprocedure::text LIKE 'share_syllabus(%';
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL: % share_syllabus functions, expected 1', n; END IF;
    RAISE NOTICE 'ok: there is one share_syllabus';
END $$;

-- Everything below runs as a logged in user, the way the app does
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000004a1';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000004a2';
    dated CONSTANT JSONB := '[{"course":"CMPUT 999","title":"Lab 1","date":"2099-01-10","category":"lab"},
                              {"course":"CMPUT 999","title":"Midterm","date":"2099-02-20","category":"midterm"}]';
    final CONSTANT JSONB := '[{"course":"CMPUT 999","title":"Final exam","category":"final",
                               "source_text":"Final exam (40%), date TBA","weight":40}]';
    two CONSTANT JSONB := '[{"course":"CMPUT 999","title":"Final exam","category":"final","source_text":"","weight":40},
                            {"course":"CMPUT 999","title":"Participation","category":"other","source_text":"","weight":5}]';
    entry UUID;
    got TEXT;
    items JSONB;
    last DATE;
    n INT;
    failed BOOLEAN;
BEGIN
    -- A shares a syllabus with a final that has no date yet
    PERFORM pg_temp.login(a);
    got := public.share_syllabus('cmput999', 'Dr. Rob Hackman', dated, final);
    IF got <> 'shared' THEN RAISE EXCEPTION 'FAIL: sharing returned %, expected shared', got; END IF;
    -- Read the way the app reads it (searchLibrary), as a logged in user
    SELECT id, undated, last_deadline INTO entry, items, last FROM public.shared_syllabi WHERE course = 'CMPUT 999';
    IF items IS DISTINCT FROM final THEN RAISE EXCEPTION 'FAIL: the entry''s undated items are %, expected the final', items; END IF;
    RAISE NOTICE 'ok: undated items are shared and can be read back';

    -- They don't change anything that works on the library's dates
    IF last <> '2099-02-20' THEN RAISE EXCEPTION 'FAIL: last_deadline is %, expected 2099-02-20', last; END IF;
    RAISE NOTICE 'ok: last_deadline is still the latest dated deadline';

    -- Sharing the course again replaces them along with the deadlines
    got := public.share_syllabus('CMPUT 999', 'Dr. Rob Hackman', dated, two);
    SELECT jsonb_array_length(undated) INTO n FROM public.shared_syllabi WHERE id = entry;
    IF got <> 'shared' OR n <> 2 THEN RAISE EXCEPTION 'FAIL: re-sharing gave % with % undated items, expected 2', got, n; END IF;
    RAISE NOTICE 'ok: re-sharing replaces the undated items';

    -- The frontend from before this migration doesn't send p_undated: still works, and means none
    got := public.share_syllabus('CMPUT 999', 'Dr. Rob Hackman', dated);
    SELECT undated INTO items FROM public.shared_syllabi WHERE id = entry;
    IF got <> 'shared' OR items <> '[]'::jsonb THEN RAISE EXCEPTION 'FAIL: the old three-argument call gave % with %', got, items; END IF;
    RAISE NOTICE 'ok: the old call without undated items still shares, with none';
    PERFORM public.share_syllabus('CMPUT 999', 'Dr. Rob Hackman', dated, final);

    -- Not a list: refused
    failed := false;
    BEGIN
        PERFORM public.share_syllabus('CMPUT 999', 'Dr. Rob Hackman', dated, '{"title":"Final exam"}');
    EXCEPTION WHEN check_violation THEN
        failed := true;
    END;
    IF NOT failed THEN RAISE EXCEPTION 'FAIL: undated items that aren''t a list were saved'; END IF;
    RAISE NOTICE 'ok: undated items must be a list';

    -- B uploads the same course and prof: counted as using A's entry, which keeps A's undated items
    PERFORM pg_temp.login(b);
    got := public.share_syllabus('CMPUT 999', 'rob hackman', dated, two);
    SELECT undated INTO items FROM public.shared_syllabi WHERE id = entry;
    IF got <> 'used' OR items IS DISTINCT FROM final THEN
        RAISE EXCEPTION 'FAIL: B matching A''s entry gave % and left undated %', got, items;
    END IF;
    RAISE NOTICE 'ok: using a classmate''s entry doesn''t change its undated items';

    -- B saved the entry with "Use" and dated the final by hand. That date is B's guess, so it's never linked for
    -- classmate date changes: only the entry's dated deadlines are.
    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text) VALUES
        (b, 'CMPUT 999', 'Lab 1', '2099-01-10', 'lab', ''),
        (b, 'CMPUT 999', 'Midterm', '2099-02-20', 'midterm', ''),
        (b, 'CMPUT 999', 'Final exam', '2099-04-20', 'final', 'Final exam (40%), date TBA');
    n := public.link_library_deadlines(entry);
    IF n <> 2 THEN RAISE EXCEPTION 'FAIL: % deadlines linked, expected the 2 dated ones', n; END IF;
    RAISE NOTICE 'ok: a final dated by hand isn''t linked to the library';
END $$;
RESET ROLE;

-- The SQL Editor doesn't show NOTICEs, only the last result. This line is only reached if no check failed.
SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
