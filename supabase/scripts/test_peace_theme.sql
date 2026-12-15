-- Tests for the Peace theme: supabase/migrations/20270114100000_peace_theme.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_peace_theme.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-000000000f20', 'test-peace-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-000000000f21', 'test-peace-b@ualberta.ca', '{"full_name": "Ben Test"}');
INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES
    ('00000000-0000-4000-8000-000000000f20', 2000, 'welcome', 'welcome'),
    ('00000000-0000-4000-8000-000000000f21', 500, 'welcome', 'welcome');

SET LOCAL ROLE authenticated;

DO $$
BEGIN
    -- In the shop at its rarity's price (epic, 600 coins, from 20270103110000_price_by_rarity_trim_shop.sql),
    -- always on sale, bought rather than earned
    IF NOT EXISTS (
        SELECT 1 FROM public.shop_items
        WHERE id = 'theme-peace' AND kind = 'theme' AND price = public.rarity_price(rarity) AND rarity = 'epic'
          AND price = 600 AND needs_badge IS NULL AND sold_from IS NULL AND sold_until IS NULL AND NOT earned_only
    ) THEN
        RAISE EXCEPTION 'FAIL: Peace isn''t in the shop as an epic theme at its rarity''s price';
    END IF;

    -- Bought and worn like any theme
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-000000000f20', 'role', 'authenticated')::text, true);
    PERFORM public.buy_item('theme-peace');
    PERFORM public.equip_item('theme', 'theme-peace');
    IF (SELECT theme FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'theme-peace'
       OR public.my_coins() <> 2000 - 600 THEN
        RAISE EXCEPTION 'FAIL: Peace couldn''t be bought and worn';
    END IF;

    -- Not without the coins
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-000000000f21', 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM public.buy_item('theme-peace');
        RAISE EXCEPTION 'FAIL: Peace was bought with 500 coins';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: Peace is sold for 600 coins and worn like any theme';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
