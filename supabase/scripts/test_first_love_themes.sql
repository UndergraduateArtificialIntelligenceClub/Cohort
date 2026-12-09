-- Tests for the First Love themes: supabase/migrations/20270102143000_first_love_themes.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_first_love_themes.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000003e0', 'test-firstlove-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000003e1', 'test-firstlove-b@ualberta.ca', '{"full_name": "Ben Test"}');
INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES
    ('00000000-0000-4000-8000-0000000003e0', 2000, 'welcome', 'welcome'),
    ('00000000-0000-4000-8000-0000000003e1', 700, 'welcome', 'welcome');

SET LOCAL ROLE authenticated;

DO $$
BEGIN
    -- Both in the shop: 800 coins each, legendary, always on sale, bought rather than earned
    IF (
        SELECT count(*) FROM public.shop_items
        WHERE id IN ('theme-firstlove', 'theme-firstlove-dusk') AND kind = 'theme' AND price = 800
          AND rarity = 'legendary' AND needs_badge IS NULL AND sold_from IS NULL AND sold_until IS NULL AND NOT earned_only
    ) <> 2 THEN
        RAISE EXCEPTION 'FAIL: First Love and First Love Dusk aren''t both in the shop as 800-coin legendary themes';
    END IF;

    -- Sold separately: buying one doesn't give the other, and either can be worn
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000003e0', 'role', 'authenticated')::text, true);
    PERFORM public.buy_item('theme-firstlove');
    PERFORM public.equip_item('theme', 'theme-firstlove');
    IF (SELECT theme FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'theme-firstlove'
       OR public.my_coins() <> 2000 - 800 THEN
        RAISE EXCEPTION 'FAIL: First Love couldn''t be bought and worn';
    END IF;
    BEGIN
        PERFORM public.equip_item('theme', 'theme-firstlove-dusk');
        RAISE EXCEPTION 'FAIL: First Love Dusk was worn without buying it';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    PERFORM public.buy_item('theme-firstlove-dusk');
    PERFORM public.equip_item('theme', 'theme-firstlove-dusk');
    IF (SELECT theme FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'theme-firstlove-dusk'
       OR public.my_coins() <> 2000 - 1600 THEN
        RAISE EXCEPTION 'FAIL: First Love Dusk couldn''t be bought and worn';
    END IF;

    -- Not without the coins
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000003e1', 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM public.buy_item('theme-firstlove');
        RAISE EXCEPTION 'FAIL: First Love was bought with 700 coins';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: First Love and First Love Dusk are sold separately for 800 coins each and worn like any theme';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
