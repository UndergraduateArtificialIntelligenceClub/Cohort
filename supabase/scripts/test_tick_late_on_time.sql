-- Tests for ticking off deadlines added after they were due: supabase/migrations/20261215100000_tick_late_on_time.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_tick_late_on_time.sql`.
--
-- Ada joined late: two deadlines were added after they were due, one was on her calendar in time but ticked late,
-- and one is ticked on time. Everything is in one transaction that is rolled back at the end, so nothing is kept.
-- Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000007a0', 'test-ticklate-a@ualberta.ca', '{"full_name": "Ada Test"}');

-- Dates relative to today in Edmonton, so the test works on any day
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, created_at) VALUES
    -- Added today, due 10 and 3 days ago: she joined after these
    ('00000000-0000-4000-8000-0000000007a0', 'TEST 989', 'Lab 1', (now() AT TIME ZONE 'America/Edmonton')::date - 10, 'lab', 's', now()),
    ('00000000-0000-4000-8000-0000000007a0', 'TEST 989', 'Lab 2', (now() AT TIME ZONE 'America/Edmonton')::date - 3, 'lab', 's', now()),
    -- Added a month ago, due 3 days ago, never ticked: really late
    ('00000000-0000-4000-8000-0000000007a0', 'TEST 989', 'Lab 3', (now() AT TIME ZONE 'America/Edmonton')::date - 3, 'lab', 's', now() - INTERVAL '30 days'),
    -- Added a month ago, due tomorrow: ticked on time
    ('00000000-0000-4000-8000-0000000007a0', 'TEST 989', 'Lab 4', (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', 's', now() - INTERVAL '30 days');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000007a0","role":"authenticated"}';

-- "Tick all", the way the app does it: one update of the late ones, then Lab 4 on its own
UPDATE public.deadlines SET done = true
WHERE user_id = '00000000-0000-4000-8000-0000000007a0' AND title IN ('Lab 1', 'Lab 2', 'Lab 3');
UPDATE public.deadlines SET done = true
WHERE user_id = '00000000-0000-4000-8000-0000000007a0' AND title = 'Lab 4';

-- Checked as the owner: on_time() is only for the database's own functions, not the app
RESET ROLE;

DO $$
DECLARE
    d RECORD;
BEGIN
    FOR d IN SELECT * FROM public.deadlines WHERE user_id = '00000000-0000-4000-8000-0000000007a0' ORDER BY title LOOP
        IF d.title IN ('Lab 1', 'Lab 2') AND d.done_at IS NOT NULL THEN
            RAISE EXCEPTION 'FAIL: % was added after it was due, so it should have no done time, got %', d.title, d.done_at;
        END IF;
        IF d.title IN ('Lab 3', 'Lab 4') AND d.done_at IS NULL THEN
            RAISE EXCEPTION 'FAIL: % was on the calendar in time, so it should get a done time', d.title;
        END IF;
        IF public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time) <> (d.title <> 'Lab 3') THEN
            RAISE EXCEPTION 'FAIL: % on time should be %', d.title, d.title <> 'Lab 3';
        END IF;
    END LOOP;
    RAISE NOTICE 'ok: added after it was due counts as on time; ticked late on its own still counts as late';
END;
$$;

-- Unticking and ticking again: still no time for the late joiner's ones
SET LOCAL ROLE authenticated;
UPDATE public.deadlines SET done = false WHERE user_id = '00000000-0000-4000-8000-0000000007a0' AND title = 'Lab 1';
UPDATE public.deadlines SET done = true WHERE user_id = '00000000-0000-4000-8000-0000000007a0' AND title = 'Lab 1';
RESET ROLE;

DO $$
BEGIN
    IF (SELECT done_at FROM public.deadlines WHERE user_id = '00000000-0000-4000-8000-0000000007a0' AND title = 'Lab 1') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: ticking again should still leave no time';
    END IF;
    RAISE NOTICE 'ok: ticking again';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
