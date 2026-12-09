-- Tests for "Plan your day" staying done after the day ends: supabase/migrations/20261231170000_starter_plan_today.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_starter_plan_today.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000003f0', 'test-plan-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000003f1', 'test-plan-b@ualberta.ca', '{"full_name": "Ben Test"}');

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    done_id BIGINT;
    undone_id BIGINT;
    plan_progress INT;
BEGIN
    -- Ada plans her day and ticks it off
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000003f0', 'role', 'authenticated')::text, true);
    INSERT INTO public.todos (list, body) VALUES ('today', 'Read chapter 3') RETURNING id INTO done_id;
    UPDATE public.todos SET done_at = now() - interval '1 day' WHERE id = done_id;
    SELECT progress INTO plan_progress FROM public.my_starter_quests() WHERE key = 'plan-today';
    IF plan_progress <> 1 THEN
        RAISE EXCEPTION 'FAIL: planning a day didn''t count (%)', plan_progress;
    END IF;

    -- The next day the app clears her ticked to-do away (lib/todos.ts). The quest stays done, and she can claim it.
    DELETE FROM public.todos WHERE id = done_id;
    SELECT progress INTO plan_progress FROM public.my_starter_quests() WHERE key = 'plan-today';
    IF plan_progress <> 1 THEN
        RAISE EXCEPTION 'FAIL: Plan your day went back to undone when the day''s ticked to-do was cleared';
    END IF;
    PERFORM public.claim_starter_quest('plan-today');
    IF NOT (SELECT claimed FROM public.my_starter_quests() WHERE key = 'plan-today') THEN
        RAISE EXCEPTION 'FAIL: Plan your day couldn''t be claimed after the day ended';
    END IF;

    -- Ben adds a to-do and deletes it without doing it: a plan taken away doesn't count
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000003f1', 'role', 'authenticated')::text, true);
    INSERT INTO public.todos (list, body) VALUES ('today', 'Gym') RETURNING id INTO undone_id;
    DELETE FROM public.todos WHERE id = undone_id;
    SELECT progress INTO plan_progress FROM public.my_starter_quests() WHERE key = 'plan-today';
    IF plan_progress <> 0 THEN
        RAISE EXCEPTION 'FAIL: a to-do deleted without being done still counted as planning a day';
    END IF;
    BEGIN
        PERFORM public.claim_starter_quest('plan-today');
        RAISE EXCEPTION 'FAIL: Plan your day was claimed with nothing planned';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: Plan your day stays done after the day ends, and a deleted plan doesn''t count';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
