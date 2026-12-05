-- Tests for supabase/migrations/20261203150000_more_notifications.sql: reminders 24 hours before a timed
-- deadline, the Sunday week summary and its hell week warning, the "How cooked are you?" nudge, and
-- "your wrapped is ready".
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_more_notifications.sql`.
--
-- It adds two test users with deadlines in February and March 2030 (so no real deadline is due then) and
-- pretends it's different times of day. 2030-03-10 is a Sunday. Everything is in one transaction that is
-- rolled back at the end, so nothing is kept. Run the whole file at once; running only part of it may skip
-- the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-0000000000f1', 'test-notify-t@ualberta.ca'),
    ('00000000-0000-4000-8000-0000000000f2', 'test-notify-h@ualberta.ca');

-- Notifications only go to people with a browser subscribed
INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth) VALUES
    ('https://push.example.com/test-notify-t', '00000000-0000-4000-8000-0000000000f1', 'k', 'a'),
    ('https://push.example.com/test-notify-h', '00000000-0000-4000-8000-0000000000f2', 'k', 'a');

-- T: a normal week. One thing on Sunday the 10th, four on Tuesday the 12th, a midterm on Thursday the 14th.
INSERT INTO public.deadlines (id, user_id, course, title, date, time, category, source_text, weight) VALUES
    ('00000000-0000-4000-8000-00000000f101', '00000000-0000-4000-8000-0000000000f1', 'STAT 151', 'Reading quiz', '2030-03-10', '23:59', 'quiz', 's', NULL),
    ('00000000-0000-4000-8000-00000000f102', '00000000-0000-4000-8000-0000000000f1', 'CMPUT 174', 'Afternoon', '2030-03-12', '14:00', 'assignment', 's', 10),
    ('00000000-0000-4000-8000-00000000f103', '00000000-0000-4000-8000-0000000000f1', 'CMPUT 174', 'Midnight', '2030-03-12', '23:59', 'assignment', 's', NULL),
    ('00000000-0000-4000-8000-00000000f104', '00000000-0000-4000-8000-0000000000f1', 'CMPUT 174', 'No time', '2030-03-12', NULL, 'lab', 's', NULL),
    ('00000000-0000-4000-8000-00000000f105', '00000000-0000-4000-8000-0000000000f1', 'STAT 151', 'Early', '2030-03-12', '07:30', 'quiz', 's', NULL),
    ('00000000-0000-4000-8000-00000000f106', '00000000-0000-4000-8000-0000000000f1', 'MATH 125', 'Midterm', '2030-03-14', '09:30', 'midterm', 's', 25);

-- H: three quiet weeks in February (10 each, done), a lab this week (3), and next week a midterm (30) and an
-- assignment (20) in two courses. Usual week = median of 3, 10, 10, 10, 50 = 10, so next week (50) is a hell week.
INSERT INTO public.deadlines (id, user_id, course, title, date, time, category, source_text, weight, done) VALUES
    ('00000000-0000-4000-8000-00000000f201', '00000000-0000-4000-8000-0000000000f2', 'CMPUT 174', 'A1', '2030-02-05', NULL, 'assignment', 's', 10, TRUE),
    ('00000000-0000-4000-8000-00000000f202', '00000000-0000-4000-8000-0000000000f2', 'CMPUT 174', 'A2', '2030-02-12', NULL, 'assignment', 's', 10, TRUE),
    ('00000000-0000-4000-8000-00000000f203', '00000000-0000-4000-8000-0000000000f2', 'CMPUT 174', 'A3', '2030-02-19', NULL, 'assignment', 's', 10, TRUE),
    ('00000000-0000-4000-8000-00000000f204', '00000000-0000-4000-8000-0000000000f2', 'CMPUT 174', 'Lab 5', '2030-03-13', NULL, 'lab', 's', NULL, FALSE),
    ('00000000-0000-4000-8000-00000000f205', '00000000-0000-4000-8000-0000000000f2', 'MATH 125', 'Midterm', '2030-03-19', '18:30', 'midterm', 's', 30, FALSE),
    ('00000000-0000-4000-8000-00000000f206', '00000000-0000-4000-8000-0000000000f2', 'CMPUT 174', 'Project', '2030-03-21', NULL, 'assignment', 's', 20, FALSE);
-- A personal item never counts toward a hell week
INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text) VALUES
    ('00000000-0000-4000-8000-00000000f207', '00000000-0000-4000-8000-0000000000f2', NULL, 'Dentist', '2030-03-20', 'personal', NULL);

DO $$
DECLARE
    t CONSTANT UUID := '00000000-0000-4000-8000-0000000000f1';
    h CONSTANT UUID := '00000000-0000-4000-8000-0000000000f2';
    got TEXT;
    row_data JSONB;
    n INT;
BEGIN
    -- ---------- Reminders ----------
    -- Monday 1:59 PM: nothing yet. 2:00 PM: only the one due Tuesday at 2:00 PM.
    SELECT string_agg(kind || ':' || title, ', ' ORDER BY kind, title) INTO got
    FROM public.pending_deadline_reminders('2030-03-11 13:59 America/Edmonton') WHERE user_id = t;
    IF got IS NOT NULL THEN RAISE EXCEPTION 'FAIL: at 1:59 PM got %', got; END IF;

    SELECT string_agg(kind || ':' || title, ', ' ORDER BY kind, title) INTO got
    FROM public.pending_deadline_reminders('2030-03-11 14:00 America/Edmonton') WHERE user_id = t;
    IF got IS DISTINCT FROM 'day_before:Afternoon' THEN RAISE EXCEPTION 'FAIL: at 2:00 PM got %', got; END IF;
    RAISE NOTICE 'ok: a timed deadline is reminded 24 hours before';

    -- 6:59 PM: still only that one. 7:00 PM: the untimed one, the 11:59 PM one and the 7:30 AM one (24 hours
    -- before those is in quiet hours), plus the 3-day heads-up for Thursday's midterm.
    SELECT string_agg(kind || ':' || title, ', ' ORDER BY kind, title) INTO got
    FROM public.pending_deadline_reminders('2030-03-11 18:59 America/Edmonton') WHERE user_id = t;
    IF got IS DISTINCT FROM 'day_before:Afternoon' THEN RAISE EXCEPTION 'FAIL: at 6:59 PM got %', got; END IF;

    SELECT string_agg(kind || ':' || title, ', ' ORDER BY kind, title) INTO got
    FROM public.pending_deadline_reminders('2030-03-11 19:00 America/Edmonton') WHERE user_id = t;
    IF got IS DISTINCT FROM 'day_before:Afternoon, day_before:Early, day_before:Midnight, day_before:No time, heads_up:Midterm' THEN
        RAISE EXCEPTION 'FAIL: at 7:00 PM got %', got;
    END IF;
    RAISE NOTICE 'ok: untimed and quiet-hours deadlines wait for 7 PM, heads-up stays at 7 PM';

    -- 11:30 PM is quiet hours: nothing, even though none of them has been sent
    SELECT count(*) INTO n FROM public.pending_deadline_reminders('2030-03-11 23:30 America/Edmonton') WHERE user_id = t;
    IF n <> 0 THEN RAISE EXCEPTION 'FAIL: % reminders pending in quiet hours', n; END IF;
    RAISE NOTICE 'ok: nothing in quiet hours';

    -- Claiming at 2:00 PM sends the afternoon one alone; at 7:00 PM the rest, without it
    SELECT data INTO row_data FROM public.claim_due_notifications('2030-03-11 14:00 America/Edmonton')
    WHERE user_id = t AND kind = 'deadlines';
    IF jsonb_array_length(row_data->'tomorrow') <> 1 OR row_data->'tomorrow'->0->>'title' <> 'Afternoon' THEN
        RAISE EXCEPTION 'FAIL: 2 PM claim was %', row_data;
    END IF;
    SELECT data INTO row_data FROM public.claim_due_notifications('2030-03-11 19:00 America/Edmonton')
    WHERE user_id = t AND kind = 'deadlines';
    SELECT string_agg(d->>'title', ', ' ORDER BY ord) INTO got
    FROM jsonb_array_elements(row_data->'tomorrow') WITH ORDINALITY AS x (d, ord);
    IF got IS DISTINCT FROM 'Early, Midnight, No time' THEN RAISE EXCEPTION 'FAIL: 7 PM claim listed %', got; END IF;
    RAISE NOTICE 'ok: each reminder is sent once, at its own time';

    -- ---------- Hell week ----------
    SELECT week_start || ' ' || due || ' ' || courses || ' ' || start_course || ' ' || start_title INTO got
    FROM public.hell_week_for(h, '2030-03-10');
    IF got IS DISTINCT FROM '2030-03-17 2 2 MATH 125 Midterm' THEN RAISE EXCEPTION 'FAIL: hell week for H was %', got; END IF;
    -- T has only one week of deadlines, so it can't be twice the usual week
    IF EXISTS (SELECT 1 FROM public.hell_week_for(t, '2030-03-10')) THEN RAISE EXCEPTION 'FAIL: T has a hell week'; END IF;
    -- Only what's still to do counts: with the midterm ticked done, that week is down to 20, under the 25 minimum
    UPDATE public.deadlines SET done = TRUE WHERE id = '00000000-0000-4000-8000-00000000f205';
    IF EXISTS (SELECT 1 FROM public.hell_week_for(h, '2030-03-10')) THEN
        RAISE EXCEPTION 'FAIL: still a hell week after the midterm was ticked done';
    END IF;
    UPDATE public.deadlines SET done = FALSE WHERE id = '00000000-0000-4000-8000-00000000f205';
    RAISE NOTICE 'ok: hell week';

    -- ---------- Your week ----------
    -- Not on a Monday, not before 10 AM, not after 2 PM
    IF EXISTS (SELECT 1 FROM public.pending_week_summaries('2030-03-11 10:00 America/Edmonton'))
       OR EXISTS (SELECT 1 FROM public.pending_week_summaries('2030-03-10 09:59 America/Edmonton'))
       OR EXISTS (SELECT 1 FROM public.pending_week_summaries('2030-03-10 14:00 America/Edmonton')) THEN
        RAISE EXCEPTION 'FAIL: a week summary is pending outside Sunday 10 AM to 2 PM';
    END IF;

    SELECT data INTO row_data FROM public.pending_week_summaries('2030-03-10 10:00 America/Edmonton') WHERE user_id = t;
    IF (row_data->>'due')::int <> 6
       OR row_data->'today'->0->>'title' <> 'Reading quiz'
       OR jsonb_array_length(row_data->'today') <> 1
       OR row_data->'biggest'->>'title' <> 'Midterm'
       OR row_data->'next'->>'title' <> 'Early'
       OR row_data->'hell' <> 'null'::jsonb THEN
        RAISE EXCEPTION 'FAIL: T''s week summary was %', row_data;
    END IF;
    RAISE NOTICE 'ok: week summary';

    SELECT data INTO row_data FROM public.pending_week_summaries('2030-03-10 10:00 America/Edmonton') WHERE user_id = h;
    IF (row_data->>'due')::int <> 1 OR row_data->'hell'->>'when' <> 'next' OR (row_data->'hell'->>'due')::int <> 2
       OR row_data->'hell'->>'start_title' <> 'Midterm' OR row_data->'biggest' <> 'null'::jsonb THEN
        RAISE EXCEPTION 'FAIL: H''s week summary was %', row_data;
    END IF;
    -- With nothing left this week, it still goes out for the warning
    UPDATE public.deadlines SET done = TRUE WHERE id = '00000000-0000-4000-8000-00000000f204';
    SELECT data INTO row_data FROM public.pending_week_summaries('2030-03-10 10:00 America/Edmonton') WHERE user_id = h;
    IF (row_data->>'due')::int <> 0 OR row_data->'hell'->>'when' <> 'next' THEN
        RAISE EXCEPTION 'FAIL: H''s empty-week summary was %', row_data;
    END IF;
    -- The Sunday it starts, it says "this"
    SELECT data INTO row_data FROM public.pending_week_summaries('2030-03-17 10:00 America/Edmonton') WHERE user_id = h;
    IF row_data->'hell'->>'when' <> 'this' OR (row_data->>'due')::int <> 3 THEN
        RAISE EXCEPTION 'FAIL: H''s hell week summary was %', row_data;
    END IF;
    RAISE NOTICE 'ok: hell week warning, one week ahead and on the day';

    -- Sent once, and switched off with deadline reminders
    SELECT count(*) INTO n FROM public.claim_due_notifications('2030-03-10 10:00 America/Edmonton') WHERE kind = 'week' AND user_id IN (t, h);
    IF n <> 2 THEN RAISE EXCEPTION 'FAIL: % week summaries claimed, expected 2', n; END IF;
    SELECT count(*) INTO n FROM public.claim_due_notifications('2030-03-10 10:05 America/Edmonton') WHERE kind = 'week' AND user_id IN (t, h);
    IF n <> 0 THEN RAISE EXCEPTION 'FAIL: week summary sent twice'; END IF;
    INSERT INTO public.notification_settings (user_id, deadlines) VALUES (h, FALSE);
    IF EXISTS (SELECT 1 FROM public.pending_week_summaries('2030-03-17 10:00 America/Edmonton') WHERE user_id = h) THEN
        RAISE EXCEPTION 'FAIL: week summary sent with deadline reminders off';
    END IF;
    DELETE FROM public.notification_settings WHERE user_id = h;
    RAISE NOTICE 'ok: week summary is sent once and respects the switch';

    -- ---------- How cooked are you? ----------
    -- Only courses in cooked_poll_courses are asked about (20261210100000_cooked_poll_courses.sql), and the list
    -- starts empty
    DELETE FROM public.cooked_poll_courses WHERE course = 'MATH 125';
    IF EXISTS (SELECT 1 FROM public.pending_cooked_asks('2030-03-14 17:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: cooked nudge for a course that isn''t in cooked_poll_courses';
    END IF;
    INSERT INTO public.cooked_poll_courses (course) VALUES ('MATH 125');
    -- T's midterm starts Thursday 9:30 AM: asked from 5 PM, until noon on Friday
    IF EXISTS (SELECT 1 FROM public.pending_cooked_asks('2030-03-14 16:59 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: cooked nudge before 5 PM';
    END IF;
    SELECT string_agg(title, ', ') INTO got FROM public.pending_cooked_asks('2030-03-14 17:00 America/Edmonton') WHERE user_id = t;
    IF got IS DISTINCT FROM 'Midterm' THEN RAISE EXCEPTION 'FAIL: cooked nudge at 5 PM was %', got; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pending_cooked_asks('2030-03-15 11:59 America/Edmonton') WHERE user_id = t)
       OR EXISTS (SELECT 1 FROM public.pending_cooked_asks('2030-03-15 12:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: cooked nudge should stay open until noon the next day';
    END IF;
    -- H's midterm starts at 6:30 PM: 3 hours later is 9:30 PM
    IF EXISTS (SELECT 1 FROM public.pending_cooked_asks('2030-03-19 21:29 America/Edmonton') WHERE user_id = h)
       OR NOT EXISTS (SELECT 1 FROM public.pending_cooked_asks('2030-03-19 21:30 America/Edmonton') WHERE user_id = h) THEN
        RAISE EXCEPTION 'FAIL: an evening exam should be asked about 3 hours after it starts';
    END IF;
    -- Quizzes are never nudged about
    IF EXISTS (SELECT 1 FROM public.pending_cooked_asks('2030-03-10 20:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: a quiz got a cooked nudge';
    END IF;
    -- Already answered: no nudge
    INSERT INTO public.cooked_votes (user_id, deadline_id, course, category, exam_date, answer)
    VALUES (t, '00000000-0000-4000-8000-00000000f106', 'MATH 125', 'midterm', '2030-03-14', 4);
    IF EXISTS (SELECT 1 FROM public.pending_cooked_asks('2030-03-14 17:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: cooked nudge after answering';
    END IF;
    DELETE FROM public.cooked_votes WHERE user_id = t;
    SELECT data INTO row_data FROM public.claim_due_notifications('2030-03-14 17:00 America/Edmonton') WHERE user_id = t AND kind = 'cooked';
    IF row_data->'exams'->0->>'course' <> 'MATH 125' THEN RAISE EXCEPTION 'FAIL: cooked claim was %', row_data; END IF;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications('2030-03-14 17:05 America/Edmonton') WHERE user_id = t AND kind = 'cooked') THEN
        RAISE EXCEPTION 'FAIL: cooked nudge sent twice';
    END IF;
    RAISE NOTICE 'ok: cooked nudge';

    -- ---------- Term wrapped ----------
    SELECT key || ' / ' || label || ' / ' || first_day || ' / ' || last_day INTO got FROM public.term_of('2030-04-30');
    IF got IS DISTINCT FROM '2030-winter / Winter 2030 / 2030-01-01 / 2030-04-30' THEN RAISE EXCEPTION 'FAIL: term_of gave %', got; END IF;
    SELECT key INTO got FROM public.term_of('2030-09-01');
    IF got IS DISTINCT FROM '2030-fall' THEN RAISE EXCEPTION 'FAIL: term_of(Sept 1) gave %', got; END IF;

    -- With no final exam on the calendar, the finals are probably just not added: wait for the 25th
    -- (20261204100000_review_fixes.sql)
    IF EXISTS (SELECT 1 FROM public.pending_wrapped('2030-04-08 10:00 America/Edmonton') WHERE user_id = t)
       OR EXISTS (SELECT 1 FROM public.pending_wrapped('2030-04-24 10:00 America/Edmonton') WHERE user_id = t)
       OR NOT EXISTS (SELECT 1 FROM public.pending_wrapped('2030-04-25 10:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: wrapped without a final exam should wait for April 25';
    END IF;
    -- A final project isn't a final exam
    UPDATE public.deadlines SET category = 'final', title = 'Final project'
    WHERE id = (SELECT d.id FROM public.deadlines d WHERE d.user_id = t AND NOT d.personal
                AND d.date BETWEEN '2030-01-01' AND '2030-03-14' ORDER BY d.date DESC, d.id LIMIT 1);
    IF EXISTS (SELECT 1 FROM public.pending_wrapped('2030-04-08 10:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: a final project counted as the final exam for wrapped';
    END IF;
    -- From here on T's last deadline of the term is their final exam, so the term is over when it's passed
    UPDATE public.deadlines SET title = 'Final exam' WHERE user_id = t AND title = 'Final project';

    -- T has 6 school deadlines this term, the last on March 14. Not before April 8, and not once a week of the
    -- next term has gone by.
    IF EXISTS (SELECT 1 FROM public.pending_wrapped('2030-03-20 10:00 America/Edmonton') WHERE user_id = t)
       OR EXISTS (SELECT 1 FROM public.pending_wrapped('2030-04-07 10:00 America/Edmonton') WHERE user_id = t)
       OR EXISTS (SELECT 1 FROM public.pending_wrapped('2030-05-08 10:00 America/Edmonton') WHERE user_id = t)
       OR EXISTS (SELECT 1 FROM public.pending_wrapped('2030-04-08 09:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: wrapped is pending at the wrong time';
    END IF;
    SELECT term_key || ' ' || survived INTO got FROM public.pending_wrapped('2030-04-08 10:00 America/Edmonton') WHERE user_id = t;
    IF got IS DISTINCT FROM '2030-winter 6' THEN RAISE EXCEPTION 'FAIL: wrapped on April 8 was %', got; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pending_wrapped('2030-05-07 10:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: wrapped should still be pending in the first week of May';
    END IF;
    -- A final still to come holds it back
    INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text)
    VALUES ('00000000-0000-4000-8000-00000000f107', t, 'MATH 125', 'Final', '2030-04-20', 'final', 's');
    IF EXISTS (SELECT 1 FROM public.pending_wrapped('2030-04-20 10:00 America/Edmonton') WHERE user_id = t)
       OR NOT EXISTS (SELECT 1 FROM public.pending_wrapped('2030-04-21 10:00 America/Edmonton') WHERE user_id = t) THEN
        RAISE EXCEPTION 'FAIL: wrapped should wait for the day after the last deadline';
    END IF;
    SELECT data INTO row_data FROM public.claim_due_notifications('2030-04-21 10:00 America/Edmonton') WHERE user_id = t AND kind = 'wrapped';
    IF row_data->>'label' <> 'Winter 2030' OR (row_data->>'survived')::int <> 7 THEN RAISE EXCEPTION 'FAIL: wrapped claim was %', row_data; END IF;
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications('2030-04-22 10:00 America/Edmonton') WHERE user_id = t AND kind = 'wrapped') THEN
        RAISE EXCEPTION 'FAIL: wrapped sent twice';
    END IF;
    RAISE NOTICE 'ok: term wrapped';

    -- ---------- Grants ----------
    IF has_function_privilege('authenticated', 'public.pending_week_summaries(timestamptz)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.hell_week_for(uuid, date)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.pending_cooked_asks(timestamptz)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.pending_wrapped(timestamptz)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.claim_due_notifications(timestamptz)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.claim_due_notifications(timestamptz)', 'EXECUTE')
       OR has_table_privilege('authenticated', 'public.notices_sent', 'SELECT') THEN
        RAISE EXCEPTION 'FAIL: app users can reach the sender''s functions or tables';
    END IF;
    IF NOT has_function_privilege('service_role', 'public.claim_due_notifications(timestamptz)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: service_role can no longer claim notifications';
    END IF;
    RAISE NOTICE 'ok: grants';
END $$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
