-- Tests for what a tick pays and why not, and the deadline badges counting the same way:
-- supabase/migrations/20261223100000_tick_payout_badges.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_tick_payout.sql`.
--
-- Ivy (I) joined a month ago. Everything is in one transaction that is rolled back at the end, so nothing is kept.
-- Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data, created_at) VALUES
    ('00000000-0000-4000-8000-0000000005a0', 'test-tp-i@ualberta.ca', '{"full_name": "Ivy Test"}', now() - interval '30 days');

-- t: today in Edmonton
INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text, created_at)
SELECT v.id::uuid, '00000000-0000-4000-8000-0000000005a0', 'TEST 996', v.title, t.today + v.due, v.category, 'x',
       now() - v.saved
FROM (SELECT (now() AT TIME ZONE 'America/Edmonton')::date AS today) t,
     (VALUES
        -- A midterm added 3 days ago and one added 10 days ago, both 2 days away
        ('00000000-0000-4000-8000-00000000a001', 'Midterm 1', 2, 'midterm', interval '3 days'),
        ('00000000-0000-4000-8000-00000000a002', 'Midterm 2', 2, 'midterm', interval '10 days'),
        -- Added just now, due tomorrow
        ('00000000-0000-4000-8000-00000000a003', 'Lab 1', 1, 'lab', interval '0 days'),
        -- Due yesterday
        ('00000000-0000-4000-8000-00000000a004', 'Lab 2', -1, 'lab', interval '7 days'),
        -- Saved a week ago, due tomorrow: for the limits
        ('00000000-0000-4000-8000-00000000a005', 'Lab 3', 1, 'lab', interval '7 days')
     ) AS v (id, title, due, category, saved);

-- Five "finals" made up just now and due tomorrow: they must not reach Exam survivor
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, created_at)
SELECT '00000000-0000-4000-8000-0000000005a0', 'TEST 996', 'Final ' || i,
       (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'final', NULL, now()
FROM generate_series(1, 5) i;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    i CONSTANT UUID := '00000000-0000-4000-8000-0000000005a0';
    r RECORD;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', i, 'role', 'authenticated')::text, true);

    UPDATE public.deadlines SET done = true WHERE id IN ('00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000a002');
    SELECT * INTO r FROM public.my_tick_payout('00000000-0000-4000-8000-00000000a001');
    IF r.amount <> 10 OR r.reason <> 'paid' THEN
        RAISE EXCEPTION 'FAIL: a midterm added 3 days before paid % (%), not 10 like any deadline', r.amount, r.reason;
    END IF;
    SELECT * INTO r FROM public.my_tick_payout('00000000-0000-4000-8000-00000000a002');
    IF r.amount <> 25 OR r.reason <> 'paid' THEN
        RAISE EXCEPTION 'FAIL: a midterm on the calendar 10 days paid % (%), not 25', r.amount, r.reason;
    END IF;
    RAISE NOTICE 'ok: an exam pays as an exam only when it was on the calendar a week ahead';

    UPDATE public.deadlines SET done = true WHERE id IN ('00000000-0000-4000-8000-00000000a003', '00000000-0000-4000-8000-00000000a004');
    SELECT * INTO r FROM public.my_tick_payout('00000000-0000-4000-8000-00000000a003');
    IF r.amount <> 0 OR r.reason <> 'added-today' THEN
        RAISE EXCEPTION 'FAIL: something added today said % (%), not added-today', r.amount, r.reason;
    END IF;
    SELECT * INTO r FROM public.my_tick_payout('00000000-0000-4000-8000-00000000a004');
    IF r.amount <> 0 OR r.reason <> 'late' THEN
        RAISE EXCEPTION 'FAIL: something ticked after its day said % (%), not late', r.amount, r.reason;
    END IF;
    RAISE NOTICE 'ok: a tick that pays nothing says why';

    -- The made-up finals, ticked: no Exam survivor progress
    UPDATE public.deadlines SET done = true WHERE user_id = i AND title LIKE 'Final %';
    SELECT * INTO r FROM public.my_badges() b WHERE b.badge = 'exams-5';
    IF r.progress <> 1 THEN
        RAISE EXCEPTION 'FAIL: Exam survivor is at % after one real midterm and five made-up finals, not 1', r.progress;
    END IF;
    SELECT * INTO r FROM public.my_badges() b WHERE b.badge = 'on-time-10';
    IF r.progress <> 2 THEN
        RAISE EXCEPTION 'FAIL: On it is at %, not 2 (only the two midterms could pay)', r.progress;
    END IF;
    RAISE NOTICE 'ok: the deadline badges count like coins';
END;
$$;

-- The limits: with 20 paid ticks already this week, the next one says so
RESET ROLE;
INSERT INTO public.coin_ledger (user_id, amount, reason, ref, created_at)
SELECT '00000000-0000-4000-8000-0000000005a0', 10, 'deadline', 'made-up-' || n,
       -- Earlier this week when there is an earlier day, so it's the week's limit and not today's. Monday noon is
       -- built as a plain date and time and only then placed in Edmonton: date_trunc() on a date gives a UTC
       -- timestamp, which put it at Sunday 11 PM in Edmonton, last week, so this failed every Monday.
       greatest(
           (date_trunc('week', (now() AT TIME ZONE 'America/Edmonton')::date)::date + time '12:00') AT TIME ZONE 'America/Edmonton',
           now() - interval '1 day')
FROM generate_series(1, 20) n;
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    i CONSTANT UUID := '00000000-0000-4000-8000-0000000005a0';
    monday BOOLEAN := extract(isodow FROM (now() AT TIME ZONE 'America/Edmonton')::date) = 1;
    r RECORD;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', i, 'role', 'authenticated')::text, true);
    UPDATE public.deadlines SET done = true WHERE id = '00000000-0000-4000-8000-00000000a005';
    SELECT * INTO r FROM public.my_tick_payout('00000000-0000-4000-8000-00000000a005');
    -- On a Monday the 20 made-up ones are today, so it's the day's limit that's hit first
    IF r.amount <> 0 OR r.reason <> (CASE WHEN monday THEN 'daily-limit' ELSE 'weekly-limit' END) THEN
        RAISE EXCEPTION 'FAIL: the 21st tick this week said % (%)', r.amount, r.reason;
    END IF;
    RAISE NOTICE 'ok: at most 20 paid ticks a week';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
