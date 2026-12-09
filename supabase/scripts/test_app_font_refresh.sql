-- Tests for the app font refresh: supabase/migrations/20261224100000_app_font_refresh.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_app_font_refresh.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000003b0', 'test-font-refresh-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000003b1', 'test-font-refresh-b@ualberta.ca', '{"full_name": "Ben Test"}');
INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES
    ('00000000-0000-4000-8000-0000000003b0', 2000, 'welcome', 'welcome'),
    ('00000000-0000-4000-8000-0000000003b1', 2000, 'welcome', 'welcome');
-- Ben bought Inter before it stopped being sold
INSERT INTO public.owned_items (user_id, item_id) VALUES ('00000000-0000-4000-8000-0000000003b1', 'app-font-inter');

SET LOCAL ROLE authenticated;

DO $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000003b0', 'role', 'authenticated')::text, true);

    -- Inter and IBM Plex Sans can't be bought any more
    BEGIN
        PERFORM public.buy_item('app-font-inter');
        RAISE EXCEPTION 'FAIL: Inter could still be bought';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.buy_item('app-font-plex');
        RAISE EXCEPTION 'FAIL: IBM Plex Sans could still be bought';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- The new ones can, and are worn where they belong
    PERFORM public.buy_item('app-font-nunito');
    PERFORM public.buy_item('app-font-playpen');
    PERFORM public.equip_item('app_font', 'app-font-playpen');
    PERFORM public.buy_item('font-script');
    PERFORM public.equip_item('font', 'font-script');
    IF (SELECT app_font FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'app-font-playpen'
       OR (SELECT font FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'font-script' THEN
        RAISE EXCEPTION 'FAIL: the new fonts weren''t worn';
    END IF;
    IF public.my_coins() <> 2000 - 200 - 250 - 250 THEN
        RAISE EXCEPTION 'FAIL: % coins left', public.my_coins();
    END IF;

    -- The cursive is a name font only
    BEGIN
        PERFORM public.equip_item('app_font', 'font-script');
        RAISE EXCEPTION 'FAIL: the cursive name font was worn as the app font';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: retired app fonts can''t be bought, the new fonts can';

    -- Tangerine (20261228100000_tangerine_app_font.sql) is an app font, bought and worn like the others
    PERFORM public.buy_item('app-font-tangerine');
    PERFORM public.equip_item('app_font', 'app-font-tangerine');
    IF (SELECT app_font FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'app-font-tangerine'
       OR public.my_coins() <> 2000 - 200 - 250 - 250 - 300 THEN
        RAISE EXCEPTION 'FAIL: Tangerine couldn''t be bought and worn as the app font';
    END IF;

    -- Whoever already owns Inter keeps wearing it
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000003b1', 'role', 'authenticated')::text, true);
    PERFORM public.equip_item('app_font', 'app-font-inter');
    IF (SELECT app_font FROM public.equipped_items WHERE user_id = auth.uid()) IS DISTINCT FROM 'app-font-inter' THEN
        RAISE EXCEPTION 'FAIL: an owner couldn''t wear a retired font';
    END IF;
    RAISE NOTICE 'ok: owners keep their retired fonts';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
