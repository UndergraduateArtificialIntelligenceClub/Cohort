-- Tests for the Reading Room, Darkroom and Aurora themes:
-- supabase/migrations/20270108100000_readingroom_darkroom_aurora_themes.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_readingroom_darkroom_aurora_themes.sql`. One transaction, rolled
-- back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-000000000d20', 'test-rda-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-000000000d21', 'test-rda-b@ualberta.ca', '{"full_name": "Ben Test"}');
INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES
    ('00000000-0000-4000-8000-000000000d20', 2000, 'welcome', 'welcome'),
    ('00000000-0000-4000-8000-000000000d21', 850, 'welcome', 'welcome');

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    item RECORD;
BEGIN
    -- Each in the shop at its rarity and its rarity's price, always on sale, bought rather than earned
    FOR item IN SELECT * FROM (VALUES
        ('theme-readingroom', 'rare', 400),
        ('theme-darkroom', 'epic', 600),
        ('theme-aurora', 'legendary', 900)
    ) AS t(id, rarity, price) LOOP
        IF NOT EXISTS (
            SELECT 1 FROM public.shop_items
            WHERE id = item.id AND kind = 'theme' AND rarity = item.rarity AND price = item.price
              AND price = public.rarity_price(rarity)
              AND needs_badge IS NULL AND sold_from IS NULL AND sold_until IS NULL AND NOT earned_only
        ) THEN
            RAISE EXCEPTION 'FAIL: % isn''t in the shop as a % theme for % coins', item.id, item.rarity, item.price;
        END IF;
    END LOOP;

    -- Bought and worn like any theme: Reading Room and Darkroom with 2000 coins leaves 1000
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-000000000d20', 'role', 'authenticated')::text, true);
    PERFORM public.buy_item('theme-readingroom');
    PERFORM public.buy_item('theme-darkroom');
    PERFORM public.equip_item('theme', 'theme-darkroom');
    IF (SELECT theme FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'theme-darkroom'
       OR public.my_coins() <> 2000 - 400 - 600 THEN
        RAISE EXCEPTION 'FAIL: Reading Room and Darkroom couldn''t be bought and worn';
    END IF;

    -- Aurora isn't sold for less than 900
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-000000000d21', 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM public.buy_item('theme-aurora');
        RAISE EXCEPTION 'FAIL: Aurora was bought with 850 coins';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: Reading Room, Darkroom and Aurora are sold at their rarity''s price and worn like any theme';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
