-- Tests for the raised weekly quests and welcome gift: supabase/migrations/20270119100000_coin_raise.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_coin_raise.sql`.
--
-- One transaction that is rolled back at the end, so nothing is kept. Run the whole file at once.
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-000000001a10', 'test-raise-a@ualberta.ca', '{"full_name": "Ana Test"}');

DO $$
BEGIN
    -- The app says "40–100" (COIN_RULES in frontend/src/lib/coins.ts)
    IF (SELECT min(reward) || '-' || max(reward) || ' of ' || count(*) FROM public.quest_pool()) <> '40-100 of 12' THEN
        RAISE EXCEPTION 'FAIL: the weekly quests aren''t 12 paying 40 to 100';
    END IF;
    IF (SELECT count(DISTINCT kind) FROM public.week_quests('2027-01-04')) <> 3 THEN
        RAISE EXCEPTION 'FAIL: a week should have one quest of each kind';
    END IF;
    IF EXISTS (SELECT 1 FROM public.coin_ledger WHERE reason = 'welcome' AND ref = 'welcome' AND amount = 50) THEN
        RAISE EXCEPTION 'FAIL: someone still has the old welcome gift';
    END IF;
    RAISE NOTICE 'ok: quests pay 40 to 100, and nobody is left on the old gift';
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-000000001a10';
    quest RECORD;
    balance INT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    PERFORM public.sync_rewards();
    PERFORM public.sync_rewards();
    IF (SELECT string_agg(amount::text, ',') FROM public.coin_ledger WHERE reason = 'welcome') IS DISTINCT FROM '100' THEN
        RAISE EXCEPTION 'FAIL: the welcome gift isn''t 100, once';
    END IF;
    RAISE NOTICE 'ok: the welcome gift is 100, once';

    -- This week's planning quest shows its new reward, and can't be claimed before it's done
    SELECT * INTO quest FROM public.my_quests() WHERE kind = 'plan';
    IF quest.reward <> (SELECT reward FROM public.week_quests(quest.week_start) WHERE key = quest.key) THEN
        RAISE EXCEPTION 'FAIL: my_quests() shows % for %', quest.reward, quest.key;
    END IF;
    BEGIN
        balance := public.claim_quest(quest.key);
        RAISE EXCEPTION 'FAIL: claimed a quest that isn''t done';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: the quest list shows the new rewards, and nothing pays before it''s done';
END;
$$;

RESET ROLE;
SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
