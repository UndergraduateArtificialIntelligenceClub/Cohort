-- Tests for the Nocturne theme: supabase/migrations/20270113100000_nocturne_theme.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_nocturne_theme.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-000000000f10', 'test-nocturne-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-000000000f11', 'test-nocturne-b@ualberta.ca', '{"full_name": "Ben Test"}');
INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES
    ('00000000-0000-4000-8000-000000000f10', 2000, 'welcome', 'welcome'),
    ('00000000-0000-4000-8000-000000000f11', 800, 'welcome', 'welcome');

SET LOCAL ROLE authenticated;

DO $$
BEGIN
    -- In the shop at its rarity's price (legendary, 900 coins, from 20270103110000_price_by_rarity_trim_shop.sql),
    -- always on sale, bought rather than earned
    IF NOT EXISTS (
        SELECT 1 FROM public.shop_items
        WHERE id = 'theme-nocturne' AND kind = 'theme' AND price = public.rarity_price(rarity) AND rarity = 'legendary'
          AND needs_badge IS NULL AND sold_from IS NULL AND sold_until IS NULL AND NOT earned_only
    ) THEN
        RAISE EXCEPTION 'FAIL: Nocturne isn''t in the shop as a legendary theme at its rarity''s price';
    END IF;

    -- Bought and worn like any theme
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-000000000f10', 'role', 'authenticated')::text, true);
    PERFORM public.buy_item('theme-nocturne');
    PERFORM public.equip_item('theme', 'theme-nocturne');
    IF (SELECT theme FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'theme-nocturne'
       OR public.my_coins() <> 2000 - 900 THEN
        RAISE EXCEPTION 'FAIL: Nocturne couldn''t be bought and worn';
    END IF;

    -- Not without the coins
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-000000000f11', 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM public.buy_item('theme-nocturne');
        RAISE EXCEPTION 'FAIL: Nocturne was bought with 800 coins';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: Nocturne is sold for 900 coins and worn like any theme';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
