-- Tests for the morning "due today" notification: supabase/migrations/20261203170000_due_today.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_due_today.sql`.
--
-- It adds a test user with deadlines on Monday 2030-03-11 and Sunday 2030-03-17 (so no real deadline is due
-- then) and pretends it's different times of day. Everything is in one transaction that is rolled back at the
-- end, so nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000000d1', 'test-due-today@ualberta.ca');

INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
VALUES ('https://push.example.com/test-due-today', '00000000-0000-4000-8000-0000000000d1', 'k', 'a');

INSERT INTO public.deadlines (id, user_id, course, title, date, time, category, source_text, done) VALUES
    -- Monday: one already over by 9am, one due at night, one with no time, one already done
    ('00000000-0000-4000-8000-00000000d101', '00000000-0000-4000-8000-0000000000d1', 'STAT 151', 'Early quiz', '2030-03-11', '08:30', 'quiz', 's', FALSE),
    ('00000000-0000-4000-8000-00000000d102', '00000000-0000-4000-8000-0000000000d1', 'CMPUT 174', 'Assignment 2', '2030-03-11', '23:59', 'assignment', 's', FALSE),
    ('00000000-0000-4000-8000-00000000d103', '00000000-0000-4000-8000-0000000000d1', 'CMPUT 174', 'Lab 4', '2030-03-11', NULL, 'lab', 's', FALSE),
    ('00000000-0000-4000-8000-00000000d104', '00000000-0000-4000-8000-0000000000d1', 'CMPUT 174', 'Finished', '2030-03-11', NULL, 'lab', 's', TRUE),
    -- Tuesday and Sunday
    ('00000000-0000-4000-8000-00000000d105', '00000000-0000-4000-8000-0000000000d1', 'MATH 125', 'Tomorrow', '2030-03-12', NULL, 'assignment', 's', FALSE),
    ('00000000-0000-4000-8000-00000000d106', '00000000-0000-4000-8000-0000000000d1', 'MATH 125', 'Sunday', '2030-03-17', NULL, 'assignment', 's', FALSE);
INSERT INTO public.deadlines (id, user_id, course, title, date, time, category, source_text) VALUES
    ('00000000-0000-4000-8000-00000000d107', '00000000-0000-4000-8000-0000000000d1', NULL, 'Dentist', '2030-03-11', '14:30', 'personal', NULL);

DO $$
DECLARE
    u CONSTANT UUID := '00000000-0000-4000-8000-0000000000d1';
    got TEXT;
    row_data JSONB;
BEGIN
    -- Not before 9am, not from noon
    IF EXISTS (SELECT 1 FROM public.pending_due_today('2030-03-11 08:59 America/Edmonton') WHERE user_id = u)
       OR EXISTS (SELECT 1 FROM public.pending_due_today('2030-03-11 12:00 America/Edmonton') WHERE user_id = u) THEN
        RAISE EXCEPTION 'FAIL: due today is pending outside 9am to noon';
    END IF;

    -- At 9am: what's still to do today. Not the 8:30 quiz (over), the done lab, or tomorrow's.
    SELECT string_agg(title, ', ' ORDER BY title) INTO got
    FROM public.pending_due_today('2030-03-11 09:00 America/Edmonton') WHERE user_id = u;
    IF got IS DISTINCT FROM 'Assignment 2, Dentist, Lab 4' THEN RAISE EXCEPTION 'FAIL: at 9am got %', got; END IF;
    RAISE NOTICE 'ok: due today lists what is left today';

    -- Its own switch: off leaves the day-before reminders alone, and the other way round
    INSERT INTO public.notification_settings (user_id, due_today) VALUES (u, FALSE);
    IF EXISTS (SELECT 1 FROM public.pending_due_today('2030-03-11 09:00 America/Edmonton') WHERE user_id = u) THEN
        RAISE EXCEPTION 'FAIL: due today sent with its switch off';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pending_deadline_reminders('2030-03-11 19:00 America/Edmonton') WHERE user_id = u AND title = 'Tomorrow') THEN
        RAISE EXCEPTION 'FAIL: switching due today off also stopped the day-before reminder';
    END IF;
    UPDATE public.notification_settings SET due_today = TRUE, deadlines = FALSE WHERE user_id = u;
    IF NOT EXISTS (SELECT 1 FROM public.pending_due_today('2030-03-11 09:00 America/Edmonton') WHERE user_id = u)
       OR EXISTS (SELECT 1 FROM public.pending_deadline_reminders('2030-03-11 19:00 America/Edmonton') WHERE user_id = u) THEN
        RAISE EXCEPTION 'FAIL: the two switches aren''t independent';
    END IF;
    -- With deadline reminders off there's no Sunday summary, so Sunday gets its due today
    IF NOT EXISTS (SELECT 1 FROM public.pending_due_today('2030-03-17 09:00 America/Edmonton') WHERE user_id = u) THEN
        RAISE EXCEPTION 'FAIL: no due today on a Sunday without the week summary';
    END IF;
    DELETE FROM public.notification_settings WHERE user_id = u;
    -- With both on, Sunday's week summary covers it
    IF EXISTS (SELECT 1 FROM public.pending_due_today('2030-03-17 09:00 America/Edmonton') WHERE user_id = u) THEN
        RAISE EXCEPTION 'FAIL: due today sent on a Sunday on top of the week summary';
    END IF;
    RAISE NOTICE 'ok: its own switch, and Sundays';

    -- Claimed once, in time order with the untimed one last
    SELECT data INTO row_data FROM public.claim_due_notifications('2030-03-11 09:00 America/Edmonton')
    WHERE user_id = u AND kind = 'today';
    SELECT string_agg(d->>'title', ', ' ORDER BY n) INTO got
    FROM jsonb_array_elements(row_data->'today') WITH ORDINALITY AS t (d, n);
    IF got IS DISTINCT FROM 'Dentist, Assignment 2, Lab 4' THEN RAISE EXCEPTION 'FAIL: claim listed %', got; END IF;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications('2030-03-11 09:05 America/Edmonton') WHERE user_id = u AND kind = 'today') THEN
        RAISE EXCEPTION 'FAIL: due today sent twice';
    END IF;
    -- The evening-before reminder for the same deadline is a different notification and still goes out
    IF NOT EXISTS (SELECT 1 FROM public.claim_due_notifications('2030-03-11 19:00 America/Edmonton') WHERE user_id = u AND kind = 'deadlines') THEN
        RAISE EXCEPTION 'FAIL: claiming due today used up the day-before reminder';
    END IF;
    RAISE NOTICE 'ok: sent once';

    IF has_function_privilege('authenticated', 'public.pending_due_today(timestamptz)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.claim_due_notifications(timestamptz)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: app users can run the sender''s functions';
    END IF;
    IF NOT has_function_privilege('service_role', 'public.claim_due_notifications(timestamptz)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: service_role can no longer claim notifications';
    END IF;
    RAISE NOTICE 'ok: grants';
END $$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
