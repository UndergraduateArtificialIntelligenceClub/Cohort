-- Tests for the "new term, add your courses" notification: supabase/migrations/20261203180000_new_term.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_new_term.sql`.
--
-- It adds test users with deadlines in Fall 2029 and pretends it's the start of Winter 2030 (January 3, 2030
-- is a Thursday) and of other terms. Everything is in one transaction that is rolled back at the end, so
-- nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-0000000000e1', 'test-new-term-back@ualberta.ca'),     -- here last term, nothing new
    ('00000000-0000-4000-8000-0000000000e2', 'test-new-term-added@ualberta.ca'),    -- already added a winter course
    ('00000000-0000-4000-8000-0000000000e3', 'test-new-term-yearlong@ualberta.ca'), -- only a full-year course from September
    ('00000000-0000-4000-8000-0000000000e4', 'test-new-term-new@ualberta.ca'),      -- never had a school deadline
    ('00000000-0000-4000-8000-0000000000e5', 'test-new-term-nopush@ualberta.ca');   -- here last term, notifications off

INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth) VALUES
    ('https://push.example.com/test-new-term-1', '00000000-0000-4000-8000-0000000000e1', 'k', 'a'),
    -- Two devices must still mean one notification row
    ('https://push.example.com/test-new-term-1b', '00000000-0000-4000-8000-0000000000e1', 'k', 'a'),
    ('https://push.example.com/test-new-term-2', '00000000-0000-4000-8000-0000000000e2', 'k', 'a'),
    ('https://push.example.com/test-new-term-3', '00000000-0000-4000-8000-0000000000e3', 'k', 'a'),
    ('https://push.example.com/test-new-term-4', '00000000-0000-4000-8000-0000000000e4', 'k', 'a');

INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, created_at) VALUES
    ('00000000-0000-4000-8000-0000000000e1', 'CMPUT 174', 'Fall final', '2029-12-12', 'final', 's', '2029-09-05'),
    ('00000000-0000-4000-8000-0000000000e2', 'CMPUT 174', 'Fall final', '2029-12-12', 'final', 's', '2029-09-05'),
    ('00000000-0000-4000-8000-0000000000e2', 'CMPUT 175', 'Winter lab', '2030-01-20', 'lab', 's', '2029-12-28'),
    ('00000000-0000-4000-8000-0000000000e3', 'CHEM 101', 'Fall midterm', '2029-10-20', 'midterm', 's', '2029-09-05'),
    ('00000000-0000-4000-8000-0000000000e3', 'CHEM 101', 'Winter midterm', '2030-02-20', 'midterm', 's', '2029-09-05'),
    ('00000000-0000-4000-8000-0000000000e5', 'CMPUT 174', 'Fall final', '2029-12-12', 'final', 's', '2029-09-05');
-- Personal dates aren't courses: one last term doesn't make someone a returning student
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, created_at) VALUES
    ('00000000-0000-4000-8000-0000000000e4', NULL, 'Dentist', '2029-11-02', 'personal', NULL, '2029-10-01');

DO $$
DECLARE
    back CONSTANT UUID := '00000000-0000-4000-8000-0000000000e1';
    got TEXT;
    row_data JSONB;
    n INT;
BEGIN
    -- Thursday January 3, 2030 at 10am: the returning student and the one with only a full-year course
    SELECT string_agg(right(user_id::text, 2), ', ' ORDER BY user_id) INTO got
    FROM public.pending_new_term('2030-01-03 10:00 America/Edmonton') WHERE right(user_id::text, 3) LIKE '0e_';
    IF got IS DISTINCT FROM 'e1, e3' THEN RAISE EXCEPTION 'FAIL: on the first day got %', got; END IF;
    SELECT label INTO got FROM public.pending_new_term('2030-01-03 10:00 America/Edmonton') WHERE user_id = back;
    IF got IS DISTINCT FROM 'Winter 2030' THEN RAISE EXCEPTION 'FAIL: label was %', got; END IF;
    RAISE NOTICE 'ok: goes to people who were here last term and have added nothing new';

    -- Not before the 3rd, not outside 10am to 2pm, not after the first week
    IF EXISTS (SELECT 1 FROM public.pending_new_term('2030-01-02 10:00 America/Edmonton') WHERE user_id = back)
       OR EXISTS (SELECT 1 FROM public.pending_new_term('2030-01-03 09:59 America/Edmonton') WHERE user_id = back)
       OR EXISTS (SELECT 1 FROM public.pending_new_term('2030-01-03 14:00 America/Edmonton') WHERE user_id = back)
       OR EXISTS (SELECT 1 FROM public.pending_new_term('2030-01-10 10:00 America/Edmonton') WHERE user_id = back) THEN
        RAISE EXCEPTION 'FAIL: new term is pending outside its week or hours';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pending_new_term('2030-01-09 13:59 America/Edmonton') WHERE user_id = back) THEN
        RAISE EXCEPTION 'FAIL: new term can''t be caught up later in the first week';
    END IF;
    -- A 3rd on a weekend waits for Monday: January 3, 2027 is a Sunday, September 3, 2028 too
    IF EXISTS (SELECT 1 FROM public.pending_new_term('2027-01-03 10:00 America/Edmonton'))
       OR EXISTS (SELECT 1 FROM public.pending_new_term('2028-09-03 10:00 America/Edmonton')) THEN
        RAISE EXCEPTION 'FAIL: new term sent on a weekend';
    END IF;
    RAISE NOTICE 'ok: the first weekday on or after the 3rd, for a week';

    -- Fall yes, Spring/Summer no (Monday September 3 and Friday May 3, 2030)
    IF NOT EXISTS (SELECT 1 FROM public.pending_new_term('2030-09-03 10:00 America/Edmonton') WHERE user_id = back) THEN
        RAISE EXCEPTION 'FAIL: no new term notification in the fall';
    END IF;
    IF EXISTS (SELECT 1 FROM public.pending_new_term('2030-05-03 10:00 America/Edmonton') WHERE user_id = back) THEN
        RAISE EXCEPTION 'FAIL: new term sent for Spring/Summer';
    END IF;
    RAISE NOTICE 'ok: Fall and Winter only';

    -- Off with the "Deadline reminders" switch
    INSERT INTO public.notification_settings (user_id, deadlines) VALUES (back, FALSE);
    IF EXISTS (SELECT 1 FROM public.pending_new_term('2030-01-03 10:00 America/Edmonton') WHERE user_id = back) THEN
        RAISE EXCEPTION 'FAIL: new term sent with deadline reminders off';
    END IF;
    DELETE FROM public.notification_settings WHERE user_id = back;

    -- Claimed once per term, as one row however many devices
    IF NOT public.notifications_waiting('2030-01-03 10:00 America/Edmonton') THEN
        RAISE EXCEPTION 'FAIL: the cron check doesn''t see the new term notification';
    END IF;
    SELECT count(*), min(data::text)::jsonb INTO n, row_data
    FROM public.claim_due_notifications('2030-01-03 10:00 America/Edmonton') WHERE user_id = back AND kind = 'new_term';
    IF n <> 1 OR row_data IS DISTINCT FROM '{"term": "2030-winter", "label": "Winter 2030"}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: claimed % rows with %', n, row_data;
    END IF;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications('2030-01-04 10:00 America/Edmonton') WHERE user_id = back AND kind = 'new_term') THEN
        RAISE EXCEPTION 'FAIL: new term sent twice in one term';
    END IF;
    -- The next term is a new one
    IF NOT EXISTS (SELECT 1 FROM public.pending_new_term('2030-09-03 10:00 America/Edmonton') WHERE user_id = back) THEN
        RAISE EXCEPTION 'FAIL: sending Winter''s used up Fall''s';
    END IF;
    RAISE NOTICE 'ok: sent once a term';

    IF has_function_privilege('authenticated', 'public.pending_new_term(timestamptz)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.pending_new_term(timestamptz)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: pending_new_term can be run by app users';
    END IF;
    RAISE NOTICE 'ok: only the sender can run it';
END;
$$;

ROLLBACK;

SELECT 'ALL TESTS PASSED' AS result;
