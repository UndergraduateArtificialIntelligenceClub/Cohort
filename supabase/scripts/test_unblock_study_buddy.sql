-- Tests for unblocking a study buddy: supabase/migrations/20261201130000_unblock_study_buddy.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_unblock_study_buddy.sql`.
--
-- A blocks B (who they chatted with in TEST 997) and reports C. Then A unblocks B. Everything is in one
-- transaction that is rolled back at the end, so nothing is kept. Run the whole file at once; running only part
-- of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000d0', 'test-unblock-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000d1', 'test-unblock-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000d2', 'test-unblock-c@ualberta.ca', '{"full_name": "Cy Test"}');

-- A and B are both in TEST 997 and TEST 996, with deadlines far in the future
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
SELECT u.id, c.course, 'Lab 1', '2030-03-11', 'lab', 's'
FROM (VALUES ('00000000-0000-4000-8000-0000000000d0'::uuid), ('00000000-0000-4000-8000-0000000000d1'::uuid)) u (id)
CROSS JOIN (VALUES ('TEST 997'), ('TEST 996')) c (course);

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
    ('TEST 997', '00000000-0000-4000-8000-0000000000d0', '00000000-0000-4000-8000-0000000000d1', 'Ada', 'Bea'),
    ('TEST 997', '00000000-0000-4000-8000-0000000000d0', '00000000-0000-4000-8000-0000000000d2', 'Ada', 'Cy');

-- Everything below runs as user A
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000d0","role":"authenticated"}';

DO $$
DECLARE
    ab BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000d1');
    ac BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000d2');
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000000d1';
    m public.study_matches;
BEGIN
    PERFORM public.block_study_buddy(ab);
    PERFORM public.report_study_buddy(ac, 'Test report');

    IF (SELECT count(*) FROM public.my_study_blocks()) <> 2 THEN
        RAISE EXCEPTION 'FAIL: A should see 2 blocked people';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.my_study_blocks() WHERE user_id = b AND name = 'Bea' AND course = 'TEST 997'
                   AND NOT reported) THEN
        RAISE EXCEPTION 'FAIL: B should be listed as Bea in TEST 997, not reported';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.my_study_blocks() WHERE name = 'Cy' AND reported) THEN
        RAISE EXCEPTION 'FAIL: C should be listed as reported';
    END IF;
    RAISE NOTICE 'ok: the blocked list shows names, course and reports';

    PERFORM public.unblock_study_buddy(b);
    IF EXISTS (SELECT 1 FROM public.my_study_blocks() WHERE user_id = b) THEN
        RAISE EXCEPTION 'FAIL: B is still blocked after unblocking';
    END IF;
    RAISE NOTICE 'ok: unblocking removes the block';

    -- Not paired again yet in the course where the chat just ended (that waits a day, see
    -- test_rematch_after_unmatch.sql), but can be in another course straight away.
    -- B joins both queues the way the app does, by searching as B: the app can't write to study_requests
    -- directly, and A isn't waiting yet, so each search just queues B.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    IF (public.find_study_buddy('TEST 997')).id IS NOT NULL OR (public.find_study_buddy('TEST 996')).id IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: B should be waiting in both courses, not paired, since A isn''t searching yet';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000000d0',
                                                               'role', 'authenticated')::text, true);
    m := public.find_study_buddy('TEST 997');
    IF m.id IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: A and B were paired again in a course where their chat ended a moment ago';
    END IF;
    m := public.find_study_buddy('TEST 996');
    IF m.id IS NULL OR m.user_b <> b THEN
        RAISE EXCEPTION 'FAIL: after unblocking, A and B should be able to pair in another course';
    END IF;
    RAISE NOTICE 'ok: unblocked people can pair in other courses straight away';
END;
$$;

-- As B: B can't see A's block list, and can't unblock themselves
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.my_study_blocks()) THEN
        RAISE EXCEPTION 'FAIL: B can see blocks they didn''t make';
    END IF;
    -- Trying to lift A's block on C does nothing, since B isn't the blocker
    PERFORM public.unblock_study_buddy('00000000-0000-4000-8000-0000000000d2');
    RAISE NOTICE 'ok: other people''s blocks stay hidden';
END;
$$;

RESET ROLE;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.study_blocks
                   WHERE blocker = '00000000-0000-4000-8000-0000000000d0'
                     AND blocked = '00000000-0000-4000-8000-0000000000d2') THEN
        RAISE EXCEPTION 'FAIL: B''s unblock call removed A''s block on C';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.study_buddy_reports
                   WHERE reported_user = '00000000-0000-4000-8000-0000000000d2') THEN
        RAISE EXCEPTION 'FAIL: the report on C should be kept';
    END IF;
    RAISE NOTICE 'ok: only your own blocks can be removed, and reports stay';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
