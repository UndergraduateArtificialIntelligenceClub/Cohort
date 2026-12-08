-- Tests for fairer coins and quests, and solid themes being Rare:
-- supabase/migrations/20261220100000_fair_quests_solid_rare.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_fair_quests.sql`.
--
-- Fay (F) is the only person. Everything is in one transaction that is rolled back at the end, so nothing is kept.
-- Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000004f0', 'test-fq-f@ualberta.ca', '{"full_name": "Fay Test"}');

-- A lab added just now, due tomorrow (the made-up kind), one saved a week ago due tomorrow (the real kind), and a
-- midterm saved a week ago for the exam quest
INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text, created_at) VALUES
    ('00000000-0000-4000-8000-00000000f001', '00000000-0000-4000-8000-0000000004f0', 'TEST 995', 'Lab 1',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', NULL, now()),
    ('00000000-0000-4000-8000-00000000f002', '00000000-0000-4000-8000-0000000004f0', 'TEST 995', 'Lab 2',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', 'x', now() - interval '7 days'),
    ('00000000-0000-4000-8000-00000000f003', '00000000-0000-4000-8000-0000000004f0', 'TEST 995', 'Midterm',
     (now() AT TIME ZONE 'America/Edmonton')::date + 10, 'midterm', 'x', now() - interval '7 days');

DO $$
BEGIN
    IF (SELECT count(*) FROM public.shop_items
        WHERE id IN ('theme-matcha', 'theme-ocean', 'theme-sakura', 'theme-lavender', 'theme-sunset', 'theme-mono',
                     'theme-gold') AND rarity = 'rare') <> 7 THEN
        RAISE EXCEPTION 'FAIL: not every solid theme is Rare';
    END IF;
    RAISE NOTICE 'ok: solid themes are Rare';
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

-- Planner: five things ticked today count as 3 for "Tick off 5 things", and the app clearing ticked to-dos away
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
    IF n <> 3 THEN
        RAISE EXCEPTION 'FAIL: plan-5-things is % after 5 ticks in one day (and clearing them), not 3', n;
    END IF;
    RAISE NOTICE 'ok: ticked to-dos still count after the app clears them, at most 3 a day';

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

-- Claimed quests that no longer add up are taken back; ones that still do stay. Whatever this week's quests are,
-- the planning one is made to add up (all four planning quests are), the other two aren't.
DO $$
DECLARE
    f CONSTANT UUID := '00000000-0000-4000-8000-0000000004f0';
    week DATE := date_trunc('week', (now() AT TIME ZONE 'America/Edmonton')::date)::date;
    plan_key TEXT;
    n INT;
    -- Two days this week that aren't today: today already has 5 ticks, and a day counts at most 3, so a tick added
    -- on today would count for nothing (this failed every Tuesday, when week + 1 is today)
    other_days DATE[] := ARRAY(
        SELECT day::date FROM generate_series(week, week + 6, INTERVAL '1 day') AS day
        WHERE day::date <> (now() AT TIME ZONE 'America/Edmonton')::date ORDER BY day LIMIT 2);
BEGIN
    INSERT INTO public.planner_activity (todo_id, kind, user_id, day, deadline_id) VALUES
        (-1, 'planned', f, week, '00000000-0000-4000-8000-00000000f003'),
        (-2, 'planned', f, week + 1, NULL),
        (-3, 'planned', f, week + 2, NULL),
        (-4, 'ticked', f, other_days[1], NULL),
        (-5, 'ticked', f, other_days[2], NULL)
    ON CONFLICT DO NOTHING;
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES (f, 15, 'planner', week::text)
    ON CONFLICT DO NOTHING;
    SELECT q.key INTO plan_key FROM public.week_quests(week) q WHERE q.kind = 'plan';
    IF public.quest_progress(f, plan_key, week) < (SELECT q.goal FROM public.week_quests(week) q WHERE q.key = plan_key) THEN
        RAISE EXCEPTION 'FAIL: the test didn''t set up enough for %', plan_key;
    END IF;

    INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
    SELECT f, q.reward, 'quest', week::text || ':' || q.key FROM public.week_quests(week) q;
    PERFORM public.recheck_quests(f);
    -- Exactly the ones that still add up are left (the planning one, and the exam one if it's this week's)
    IF EXISTS (
        SELECT 1 FROM public.week_quests(week) q
        WHERE (public.quest_progress(f, q.key, week) >= q.goal) <> EXISTS (
            SELECT 1 FROM public.coin_ledger c WHERE c.user_id = f AND c.reason = 'quest' AND c.ref = week::text || ':' || q.key
        )
    ) OR NOT EXISTS (
        SELECT 1 FROM public.coin_ledger WHERE user_id = f AND reason = 'quest' AND ref = week::text || ':' || plan_key
    ) THEN
        SELECT count(*) INTO n FROM public.coin_ledger WHERE user_id = f AND reason = 'quest';
        RAISE EXCEPTION 'FAIL: rechecking left % claimed quests that don''t match what adds up', n;
    END IF;
    RAISE NOTICE 'ok: a claimed quest that no longer adds up is taken back, one that does stays';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
