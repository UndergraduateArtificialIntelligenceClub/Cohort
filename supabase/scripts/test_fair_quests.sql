-- Tests for fairer coins and quests, and solid themes being Rare:
-- supabase/migrations/20261220100000_fair_quests_solid_rare.sql, and the gentler rules after it in
-- 20261222100000_quest_first_days.sql (first days on Cohort, claimed quests stay claimed, every planner tick counts).
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_fair_quests.sql`.
--
-- Fay (F) joined two weeks ago; Gus (G) joined today. Everything is in one transaction that is rolled back at the end, so nothing is kept.
-- Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data, created_at) VALUES
    ('00000000-0000-4000-8000-0000000004f0', 'test-fq-f@ualberta.ca', '{"full_name": "Fay Test"}', now() - interval '14 days'),
    ('00000000-0000-4000-8000-0000000004f1', 'test-fq-g@ualberta.ca', '{"full_name": "Gus Test"}', now());

-- A lab added just now, due tomorrow (the made-up kind), one saved a week ago due tomorrow (the real kind), and a
-- midterm saved a week ago for the exam quest
INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text, created_at) VALUES
    ('00000000-0000-4000-8000-00000000f001', '00000000-0000-4000-8000-0000000004f0', 'TEST 995', 'Lab 1',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', NULL, now()),
    ('00000000-0000-4000-8000-00000000f002', '00000000-0000-4000-8000-0000000004f0', 'TEST 995', 'Lab 2',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', 'x', now() - interval '7 days'),
    ('00000000-0000-4000-8000-00000000f003', '00000000-0000-4000-8000-0000000004f0', 'TEST 995', 'Midterm',
     (now() AT TIME ZONE 'America/Edmonton')::date + 10, 'midterm', 'x', now() - interval '7 days'),
    -- Gus's first upload, just now: due tomorrow
    ('00000000-0000-4000-8000-00000000f004', '00000000-0000-4000-8000-0000000004f1', 'TEST 995', 'Lab 1',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', 'x', now());

DO $$
BEGIN
    -- Rare when this ran; Uncommon since 20270103100000_shop_rarity_tiers.sql, which also took Gilded out
    IF (SELECT count(*) FROM public.shop_items
        WHERE id IN ('theme-matcha', 'theme-ocean', 'theme-sakura', 'theme-lavender', 'theme-sunset')
          AND rarity = 'uncommon') <> 5 THEN
        RAISE EXCEPTION 'FAIL: not every solid theme is Uncommon';
    END IF;
    RAISE NOTICE 'ok: solid themes are Uncommon';
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    f CONSTANT UUID := '00000000-0000-4000-8000-0000000004f0';
    balance INT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', f, 'role', 'authenticated')::text, true);

    -- Added and ticked in one go: no coins
    balance := public.my_coins();
    UPDATE public.deadlines SET done = true WHERE id = '00000000-0000-4000-8000-00000000f001';
    IF public.my_coins() <> balance THEN
        RAISE EXCEPTION 'FAIL: a deadline added and ticked the same day paid % coins', public.my_coins() - balance;
    END IF;
    RAISE NOTICE 'ok: adding something and ticking it straight away pays nothing';

    -- Saved a week ago: pays, and deleting it takes the coins back
    UPDATE public.deadlines SET done = true WHERE id = '00000000-0000-4000-8000-00000000f002';
    IF public.my_coins() <> balance + 10 THEN
        RAISE EXCEPTION 'FAIL: a lab saved a week ago and ticked on time paid % instead of 10', public.my_coins() - balance;
    END IF;
    DELETE FROM public.deadlines WHERE id = '00000000-0000-4000-8000-00000000f002';
    IF public.my_coins() <> balance THEN
        RAISE EXCEPTION 'FAIL: deleting a deadline ticked just now kept its coins';
    END IF;
    RAISE NOTICE 'ok: a real tick pays, and deleting it takes the coins back';
END;
$$;

-- Someone who joined today: a deadline added today and ticked today pays
DO $$
DECLARE
    g CONSTANT UUID := '00000000-0000-4000-8000-0000000004f1';
    balance INT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', g, 'role', 'authenticated')::text, true);
    balance := public.my_coins();
    UPDATE public.deadlines SET done = true WHERE id = '00000000-0000-4000-8000-00000000f004';
    IF public.my_coins() <> balance + 10 THEN
        RAISE EXCEPTION 'FAIL: in their first days, a tick on something added today paid % instead of 10', public.my_coins() - balance;
    END IF;
    RAISE NOTICE 'ok: in someone''s first days, ticking what they just added pays';
END;
$$;

-- Planner: five things ticked today all count for "Tick off 5 things", and the app clearing ticked to-dos away
-- doesn't lose them
DO $$
DECLARE
    f CONSTANT UUID := '00000000-0000-4000-8000-0000000004f0';
    week DATE := date_trunc('week', (now() AT TIME ZONE 'America/Edmonton')::date)::date;
    kept BIGINT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', f, 'role', 'authenticated')::text, true);
    INSERT INTO public.todos (list, body) SELECT 'today', 'Thing ' || i FROM generate_series(1, 5) i;
    UPDATE public.todos SET done_at = now() WHERE user_id = f;
    INSERT INTO public.todos (list, body) VALUES ('today', 'Never done') RETURNING id INTO kept;
    -- What loadTodos does with yesterday's ticked ones
    DELETE FROM public.todos WHERE user_id = f AND done_at IS NOT NULL;
    PERFORM set_config('test.kept', kept::text, true);
END;
$$;

RESET ROLE;

DO $$
DECLARE
    f CONSTANT UUID := '00000000-0000-4000-8000-0000000004f0';
    week DATE := date_trunc('week', (now() AT TIME ZONE 'America/Edmonton')::date)::date;
    n INT;
BEGIN
    n := public.quest_progress(f, 'plan-5-things', week);
    IF n <> 5 THEN
        RAISE EXCEPTION 'FAIL: plan-5-things is % after 5 ticks in one day (and clearing them), not 5', n;
    END IF;
    RAISE NOTICE 'ok: ticked to-dos still count after the app clears them';

    -- Deleting a to-do that was never done takes its "planned" back
    IF NOT EXISTS (SELECT 1 FROM public.planner_activity WHERE todo_id = current_setting('test.kept')::bigint) THEN
        RAISE EXCEPTION 'FAIL: putting something on Today wasn''t logged';
    END IF;
    DELETE FROM public.todos WHERE id = current_setting('test.kept')::bigint;
    IF EXISTS (SELECT 1 FROM public.planner_activity WHERE todo_id = current_setting('test.kept')::bigint) THEN
        RAISE EXCEPTION 'FAIL: deleting a to-do that was never done kept it in the log';
    END IF;
    RAISE NOTICE 'ok: a plan that''s taken away unticked doesn''t count';
END;
$$;

-- A claimed quest stays claimed, even when what it counted is undone
DO $$
DECLARE
    f CONSTANT UUID := '00000000-0000-4000-8000-0000000004f0';
    week DATE := date_trunc('week', (now() AT TIME ZONE 'America/Edmonton')::date)::date;
BEGIN
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
    SELECT f, q.reward, 'quest', week::text || ':' || q.key FROM public.week_quests(week) q;
    UPDATE public.deadlines SET done = false WHERE id = '00000000-0000-4000-8000-00000000f001';
    DELETE FROM public.deadlines WHERE id = '00000000-0000-4000-8000-00000000f003';
    DELETE FROM public.planner_activity WHERE user_id = f;
    IF (SELECT count(*) FROM public.coin_ledger WHERE user_id = f AND reason = 'quest') <> 3 THEN
        RAISE EXCEPTION 'FAIL: undoing things took back a claimed quest';
    END IF;
    IF to_regprocedure('public.recheck_quests(uuid)') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: recheck_quests() is still there';
    END IF;
    RAISE NOTICE 'ok: a claimed quest stays claimed';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
