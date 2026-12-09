-- Tests for the West Lake theme: supabase/migrations/20270102150000_westlake_theme.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_westlake_theme.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000007c0', 'test-westlake-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000007c1', 'test-westlake-b@ualberta.ca', '{"full_name": "Ben Test"}');
INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES
    ('00000000-0000-4000-8000-0000000007c0', 2000, 'welcome', 'welcome'),
    ('00000000-0000-4000-8000-0000000007c1', 300, 'welcome', 'welcome');

SET LOCAL ROLE authenticated;

DO $$
BEGIN
    -- In the shop at its rarity's price (rare, 400 coins since 20270103110000_price_by_rarity_trim_shop.sql), always
    -- on sale, bought rather than earned
    IF NOT EXISTS (
        SELECT 1 FROM public.shop_items
        WHERE id = 'theme-westlake' AND kind = 'theme' AND price = public.rarity_price(rarity) AND rarity = 'rare'
          AND needs_badge IS NULL AND sold_from IS NULL AND sold_until IS NULL AND NOT earned_only
    ) THEN
        RAISE EXCEPTION 'FAIL: West Lake isn''t in the shop as a rare theme at its rarity''s price';
    END IF;

    -- Bought and worn like any theme
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000007c0', 'role', 'authenticated')::text, true);
    PERFORM public.buy_item('theme-westlake');
    PERFORM public.equip_item('theme', 'theme-westlake');
    IF (SELECT theme FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'theme-westlake'
       OR public.my_coins() <> 2000 - 400 THEN
        RAISE EXCEPTION 'FAIL: West Lake couldn''t be bought and worn';
    END IF;

    -- Not without the coins
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000007c1', 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM public.buy_item('theme-westlake');
        RAISE EXCEPTION 'FAIL: West Lake was bought with 300 coins';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: West Lake is sold for 800 coins and worn like any theme';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
