-- Tests for the starter quests: supabase/migrations/20261219100000_starter_quests.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_starter_quests.sql`.
--
-- Ada (A) and Bea (B) have a chat in TEST 994. Everything is in one transaction that is rolled back at the end, so
-- nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000003a0', 'test-sq-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000003b0', 'test-sq-b@ualberta.ca', '{"full_name": "Bea Test"}');

-- A lab saved a week ago (counts once ticked on time), one added on the day it's due (doesn't), and a personal
-- item (never counts)
INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text, created_at) VALUES
    ('00000000-0000-4000-8000-00000000e001', '00000000-0000-4000-8000-0000000003a0', 'TEST 994', 'Lab 1',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', 'x', now() - interval '7 days'),
    ('00000000-0000-4000-8000-00000000e002', '00000000-0000-4000-8000-0000000003a0', 'TEST 994', 'Lab 2',
     (now() AT TIME ZONE 'America/Edmonton')::date, 'lab', 'x', now()),
    ('00000000-0000-4000-8000-00000000e003', '00000000-0000-4000-8000-0000000003a0', NULL, 'Dentist',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'personal', NULL, now() - interval '7 days');

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000003a0';
    progress INT;
    balance INT;
    n INT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);

    SELECT count(*) INTO n FROM public.my_starter_quests();
    -- 8 since 20270117100000_starter_all_courses_reminders.sql added "Add all your courses" and "Turn on reminders"
    IF n <> 8 THEN
        RAISE EXCEPTION 'FAIL: % starter quests, not 8', n;
    END IF;
    SELECT q.progress INTO progress FROM public.my_starter_quests() q WHERE q.key = 'add-course';
    IF progress <> 1 THEN
        RAISE EXCEPTION 'FAIL: a saved course didn''t count for add-course';
    END IF;
    RAISE NOTICE 'ok: six starter quests, and a saved course counts';

    -- Ticking the one added on its due day, and the personal item, doesn't finish "first-on-time"
    UPDATE public.deadlines SET done = true, done_at = now()
    WHERE id IN ('00000000-0000-4000-8000-00000000e002', '00000000-0000-4000-8000-00000000e003');
    SELECT q.progress INTO progress FROM public.my_starter_quests() q WHERE q.key = 'first-on-time';
    IF progress <> 0 THEN
        RAISE EXCEPTION 'FAIL: something added on its due day or a personal item counted as on time';
    END IF;
    BEGIN
        PERFORM public.claim_starter_quest('first-on-time');
        RAISE EXCEPTION 'FAIL: claimed a starter quest that isn''t done';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    UPDATE public.deadlines SET done = true, done_at = now() WHERE id = '00000000-0000-4000-8000-00000000e001';
    SELECT q.progress INTO progress FROM public.my_starter_quests() q WHERE q.key = 'first-on-time';
    IF progress <> 1 THEN
        RAISE EXCEPTION 'FAIL: a lab saved a week ago and ticked on time didn''t count';
    END IF;
    RAISE NOTICE 'ok: only a deadline saved before its due day and ticked on time counts';

    -- Claiming pays once
    balance := public.my_coins();
    PERFORM public.claim_starter_quest('add-course');
    PERFORM public.claim_starter_quest('add-course');
    IF public.my_coins() <> balance + 30 THEN
        RAISE EXCEPTION 'FAIL: add-course paid % instead of 30 once', public.my_coins() - balance;
    END IF;
    IF NOT (SELECT q.claimed FROM public.my_starter_quests() q WHERE q.key = 'add-course') THEN
        RAISE EXCEPTION 'FAIL: add-course doesn''t show as claimed';
    END IF;
    BEGIN
        PERFORM public.claim_starter_quest('make-a-million');
        RAISE EXCEPTION 'FAIL: claimed a quest that doesn''t exist';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: a starter quest pays once, and only real ones can be claimed';

    -- Planning, a picture, a classmate and a first message
    INSERT INTO public.todos (list, body) VALUES ('today', 'Read chapter 3');
    PERFORM public.save_avatar('📚', 2, NULL);
    SELECT count(*) INTO n FROM public.my_starter_quests() q
    WHERE q.key IN ('plan-today', 'pick-picture') AND q.progress = q.goal;
    IF n <> 2 THEN
        RAISE EXCEPTION 'FAIL: planning a day or picking a picture didn''t count';
    END IF;
    SELECT count(*) INTO n FROM public.my_starter_quests() q
    WHERE q.key IN ('find-classmate', 'say-hi') AND q.progress > 0;
    IF n <> 0 THEN
        RAISE EXCEPTION 'FAIL: find-classmate or say-hi counted before there was a chat';
    END IF;
    RAISE NOTICE 'ok: planning a day and picking a picture count';
END;
$$;

RESET ROLE;

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES ('TEST 994', '00000000-0000-4000-8000-0000000003a0', '00000000-0000-4000-8000-0000000003b0', 'Ada', 'Bea', now(), now());

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000003a0';
    chat BIGINT;
    n INT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT conversation_id INTO chat FROM public.my_study_conversations() WHERE course = 'TEST 994';
    INSERT INTO public.study_messages (conversation_id, body) VALUES (chat, 'Hi!');
    SELECT count(*) INTO n FROM public.my_starter_quests() q
    WHERE q.key IN ('find-classmate', 'say-hi') AND q.progress = q.goal;
    IF n <> 2 THEN
        RAISE EXCEPTION 'FAIL: a study buddy and a first message didn''t count';
    END IF;
    RAISE NOTICE 'ok: finding a classmate and saying hi count';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
