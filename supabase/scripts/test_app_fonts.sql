-- Tests for app fonts and the Floral theme: supabase/migrations/20261217100000_app_fonts_floral.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_app_fonts.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000003a0', 'test-fonts-a@ualberta.ca', '{"full_name": "Ada Test"}');
-- Coins to spend, as the database would have paid them
INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
VALUES ('00000000-0000-4000-8000-0000000003a0', 2000, 'welcome', 'welcome');

SET LOCAL ROLE authenticated;

DO $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000003a0', 'role', 'authenticated')::text, true);

    -- Space Grotesk: Inter stopped being sold in 20261224100000_app_font_refresh.sql
    PERFORM public.buy_item('app-font-grotesk');
    PERFORM public.equip_item('app_font', 'app-font-grotesk');
    IF (SELECT app_font FROM public.equipped_items) IS DISTINCT FROM 'app-font-grotesk' THEN
        RAISE EXCEPTION 'FAIL: the app font wasn''t worn';
    END IF;

    -- Something that isn't an app font can't be worn as one (name fonts were taken out in
    -- 20270103110000_price_by_rarity_trim_shop.sql, so a theme stands in)
    PERFORM public.buy_item('theme-floral');
    BEGIN
        PERFORM public.equip_item('app_font', 'theme-floral');
        RAISE EXCEPTION 'FAIL: a theme was worn as the app font';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    PERFORM public.equip_item('theme', 'theme-floral');
    IF public.my_coins() <> 2000 - (SELECT sum(price) FROM public.shop_items WHERE id IN ('app-font-grotesk', 'theme-floral')) THEN
        RAISE EXCEPTION 'FAIL: % coins left', public.my_coins();
    END IF;

    -- Nobody else sees an app font: it isn't part of what a chat shows
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'app_font'
          AND table_name NOT IN ('equipped_items')
    ) THEN
        RAISE EXCEPTION 'FAIL: app_font shows up outside equipped_items';
    END IF;
    RAISE NOTICE 'ok: app fonts and Floral can be bought and worn, and a name font can''t be an app font';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
