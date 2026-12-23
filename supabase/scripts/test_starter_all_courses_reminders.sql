-- Tests for "Add all your courses", "Turn on reminders" and how many courses someone takes each term:
-- supabase/migrations/20270117100000_starter_all_courses_reminders.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_starter_all_courses_reminders.sql`. One transaction, rolled back at
-- the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000004a0', 'test-courses-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000004b0', 'test-courses-b@ualberta.ca', '{"full_name": "Ben Test"}');

-- Ada: two courses in Winter 2030 (one with two deadlines), one in Fall 2030, and a personal item in Winter
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text) VALUES
    ('00000000-0000-4000-8000-0000000004a0', 'ZZTS 101', 'Lab 1', '2030-01-20', 'lab', 's'),
    ('00000000-0000-4000-8000-0000000004a0', 'ZZTS 101', 'Final', '2030-04-25', 'final', 's'),
    ('00000000-0000-4000-8000-0000000004a0', 'ZZTS 102', 'Essay', '2030-02-10', 'assignment', NULL),
    ('00000000-0000-4000-8000-0000000004a0', 'ZZTS 103', 'Quiz 1', '2030-10-01', 'quiz', 's'),
    ('00000000-0000-4000-8000-0000000004a0', NULL, 'Dentist', '2030-02-11', 'personal', NULL);

-- Ben: three courses in Winter 2030, none in Fall
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text) VALUES
    ('00000000-0000-4000-8000-0000000004b0', 'ZZTS 101', 'Lab 1', '2030-01-20', 'lab', 's'),
    ('00000000-0000-4000-8000-0000000004b0', 'ZZTS 102', 'Essay', '2030-02-10', 'assignment', 's'),
    ('00000000-0000-4000-8000-0000000004b0', 'ZZTS 104', 'Midterm', '2030-03-01', 'midterm', 's');

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    q RECORD;
    keys TEXT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a0', 'role', 'authenticated')::text, true);

    -- Both new quests are there, in order, after "Add your first course"
    SELECT string_agg(s.key, ',') INTO keys FROM public.my_starter_quests() s;
    IF keys <> 'add-course,all-courses,reminders-on,first-on-time,plan-today,pick-picture,find-classmate,say-hi' THEN
        RAISE EXCEPTION 'FAIL: starter quests are %', keys;
    END IF;

    -- Never answered: the goal is 3 and progress is her fullest term (2 in Winter; the personal item doesn't count)
    SELECT * INTO q FROM public.my_starter_quests() s WHERE s.key = 'all-courses';
    IF q.goal <> 3 OR q.progress <> 2 THEN
        RAISE EXCEPTION 'FAIL: unanswered all-courses was %/% (want 2/3)', q.progress, q.goal;
    END IF;
    BEGIN
        PERFORM public.claim_starter_quest('all-courses');
        RAISE EXCEPTION 'FAIL: all-courses was claimed at 2 of 3';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- She says she takes 2 in Winter: done, and it pays once
    PERFORM public.set_term_courses('2030-winter', 2);
    SELECT * INTO q FROM public.my_starter_quests() s WHERE s.key = 'all-courses';
    IF q.goal <> 2 OR q.progress <> 2 THEN
        RAISE EXCEPTION 'FAIL: all-courses after answering 2 was %/%', q.progress, q.goal;
    END IF;
    PERFORM public.claim_starter_quest('all-courses');
    PERFORM public.claim_starter_quest('all-courses');
    IF (SELECT count(*) FROM public.coin_ledger c WHERE c.reason = 'starter' AND c.ref = 'all-courses') <> 1
       OR (SELECT sum(c.amount) FROM public.coin_ledger c WHERE c.reason = 'starter' AND c.ref = 'all-courses') <> 30 THEN
        RAISE EXCEPTION 'FAIL: all-courses didn''t pay 30 exactly once';
    END IF;

    -- Answering a later term moves the goal there (1 course in Fall), and a claimed quest stays claimed
    PERFORM public.set_term_courses('2030-fall', 4);
    SELECT * INTO q FROM public.my_starter_quests() s WHERE s.key = 'all-courses';
    IF q.goal <> 4 OR q.progress <> 1 OR NOT q.claimed THEN
        RAISE EXCEPTION 'FAIL: after answering Fall, all-courses was %/% claimed=%', q.progress, q.goal, q.claimed;
    END IF;

    -- Changing an answer keeps one row per term
    PERFORM public.set_term_courses('2030-fall', 5);
    IF (SELECT count(*) FROM public.term_course_counts) <> 2
       OR (SELECT c.courses FROM public.term_course_counts c WHERE c.term = '2030-fall') <> 5 THEN
        RAISE EXCEPTION 'FAIL: changing an answer didn''t update the one row';
    END IF;

    -- Reminders: not done until a device has notifications on
    SELECT * INTO q FROM public.my_starter_quests() s WHERE s.key = 'reminders-on';
    IF q.progress <> 0 THEN
        RAISE EXCEPTION 'FAIL: reminders-on started done';
    END IF;
    BEGIN
        PERFORM public.claim_starter_quest('reminders-on');
        RAISE EXCEPTION 'FAIL: reminders-on was claimed with notifications off';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: all-courses goal follows the answer, falls back to 3, and pays once';
END;
$$;

-- Bad answers are refused, and nobody can write or read the table directly
DO $$
BEGIN
    BEGIN
        PERFORM public.set_term_courses('2030-winter', 0);
        RAISE EXCEPTION 'FAIL: 0 courses was saved';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.set_term_courses('2030-winter', 8);
        RAISE EXCEPTION 'FAIL: 8 courses was saved';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.set_term_courses('2030-autumn', 5);
        RAISE EXCEPTION 'FAIL: a made-up term was saved';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO public.term_course_counts (user_id, term, courses)
        VALUES ('00000000-0000-4000-8000-0000000004a0', '2031-winter', 3);
        RAISE EXCEPTION 'FAIL: the table could be written directly';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    BEGIN
        PERFORM public.courses_in_term('00000000-0000-4000-8000-0000000004b0', '2030-winter');
        RAISE EXCEPTION 'FAIL: courses_in_term could be called for someone else';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    -- Ben can't see Ada's answers
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004b0', 'role', 'authenticated')::text, true);
    IF (SELECT count(*) FROM public.term_course_counts) <> 0 THEN
        RAISE EXCEPTION 'FAIL: someone else''s course counts were readable';
    END IF;
    RAISE NOTICE 'ok: bad answers refused, the table is private and only set_term_courses writes it';
END;
$$;

-- Ben: says 5 in Winter with 3 added, so it isn't done until he adds more or corrects it to 3
DO $$
DECLARE
    q RECORD;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004b0', 'role', 'authenticated')::text, true);
    PERFORM public.set_term_courses('2030-winter', 5);
    SELECT * INTO q FROM public.my_starter_quests() s WHERE s.key = 'all-courses';
    IF q.goal <> 5 OR q.progress <> 3 THEN
        RAISE EXCEPTION 'FAIL: Ben''s all-courses was %/% (want 3/5)', q.progress, q.goal;
    END IF;
    BEGIN
        PERFORM public.claim_starter_quest('all-courses');
        RAISE EXCEPTION 'FAIL: all-courses was claimed at 3 of 5';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    PERFORM public.set_term_courses('2030-winter', 3);
    PERFORM public.claim_starter_quest('all-courses');
    RAISE NOTICE 'ok: all-courses waits for every course, and a corrected answer counts';
END;
$$;

-- Ada turns notifications on (the app saves the subscription through its own function; here it's added directly)
RESET ROLE;
INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
VALUES ('https://push.example/test-courses-a', '00000000-0000-4000-8000-0000000004a0', 'k', 'a');
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    q RECORD;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a0', 'role', 'authenticated')::text, true);
    SELECT * INTO q FROM public.my_starter_quests() s WHERE s.key = 'reminders-on';
    IF q.progress <> 1 OR q.goal <> 1 THEN
        RAISE EXCEPTION 'FAIL: reminders-on with a device on was %/%', q.progress, q.goal;
    END IF;
    PERFORM public.claim_starter_quest('reminders-on');
    IF (SELECT sum(c.amount) FROM public.coin_ledger c WHERE c.reason = 'starter' AND c.ref = 'reminders-on') <> 25 THEN
        RAISE EXCEPTION 'FAIL: reminders-on didn''t pay 25';
    END IF;
    RAISE NOTICE 'ok: reminders-on is done once a device has notifications on';
END;
$$;

-- Turning them off again later doesn't take the claim back
RESET ROLE;
DELETE FROM public.push_subscriptions WHERE endpoint = 'https://push.example/test-courses-a';
SET LOCAL ROLE authenticated;

DO $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a0', 'role', 'authenticated')::text, true);
    IF NOT (SELECT s.claimed FROM public.my_starter_quests() s WHERE s.key = 'reminders-on') THEN
        RAISE EXCEPTION 'FAIL: turning notifications off took back a claimed quest';
    END IF;
    RAISE NOTICE 'ok: a claimed quest stays claimed';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
