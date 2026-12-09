-- Tests for prices following rarity and the trimmed shop: supabase/migrations/20270103110000_price_by_rarity_trim_shop.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_price_by_rarity.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000008a0', 'test-price-a@ualberta.ca', '{"full_name": "Ada Test"}');

DO $$
DECLARE
    wrong TEXT;
BEGIN
    -- Every item for sale costs its rarity's price; earned-only items are free
    SELECT string_agg(id || ' (' || rarity || ') costs ' || price, '; ') INTO wrong
    FROM public.shop_items
    WHERE price <> CASE WHEN earned_only THEN 0 ELSE
        CASE rarity WHEN 'common' THEN 100 WHEN 'uncommon' THEN 200 WHEN 'rare' THEN 400 WHEN 'epic' THEN 600
                    WHEN 'legendary' THEN 900 WHEN 'mythical' THEN 1200 END END;
    IF wrong IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: off the ladder: %', wrong;
    END IF;
    RAISE NOTICE 'ok: every price follows its rarity';

    -- A few by name, so a wrong ladder can't pass by being wrong everywhere
    IF (SELECT price FROM public.shop_items WHERE id = 'theme-storm') <> 1200
       OR (SELECT price FROM public.shop_items WHERE id = 'theme-stardust') <> 900
       OR (SELECT price FROM public.shop_items WHERE id = 'theme-floral') <> 400
       OR (SELECT price FROM public.shop_items WHERE id = 'theme-matcha') <> 200
       OR (SELECT price FROM public.shop_items WHERE id = 'title-night-owl') <> 100
       OR (SELECT price FROM public.shop_items WHERE id = 'app-font-literata') <> 200
       OR (SELECT price FROM public.shop_items WHERE id = 'frame-orbit') <> 900 THEN
        RAISE EXCEPTION 'FAIL: a price isn''t what the ladder says';
    END IF;
    RAISE NOTICE 'ok: the ladder';

    -- A new item can't be priced off the ladder, and changing its rarity changes its price
    INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity) VALUES ('title-test-price', 'title', 5, NULL, 'rare');
    IF (SELECT price FROM public.shop_items WHERE id = 'title-test-price') <> 400 THEN
        RAISE EXCEPTION 'FAIL: a new item kept a made-up price';
    END IF;
    UPDATE public.shop_items SET rarity = 'mythical' WHERE id = 'title-test-price';
    IF (SELECT price FROM public.shop_items WHERE id = 'title-test-price') <> 1200 THEN
        RAISE EXCEPTION 'FAIL: changing the rarity didn''t change the price';
    END IF;
    RAISE NOTICE 'ok: the trigger keeps prices on the ladder';

    -- Name fonts, confetti and the plain frames are gone
    IF EXISTS (SELECT 1 FROM public.shop_items
               WHERE kind IN ('font', 'confetti') OR id IN ('frame-ring', 'frame-dashed', 'frame-double')) THEN
        RAISE EXCEPTION 'FAIL: a removed item is still in the shop';
    END IF;
    RAISE NOTICE 'ok: name fonts, confetti and plain frames are gone';

    -- The Questor badge comes with its title, free
    IF NOT EXISTS (SELECT 1 FROM public.shop_items
                   WHERE id = 'title-side-quest' AND kind = 'title' AND needs_badge = 'quests-10' AND earned_only
                     AND price = 0) THEN
        RAISE EXCEPTION 'FAIL: the Questor badge has no title';
    END IF;
    INSERT INTO public.user_badges (user_id, badge) VALUES ('00000000-0000-4000-8000-0000000008a0', 'quests-10');
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000008a0', 'role', 'authenticated')::text, true);
    PERFORM public.sync_rewards();
    IF NOT EXISTS (SELECT 1 FROM public.owned_items WHERE user_id = auth.uid() AND item_id = 'title-side-quest') THEN
        RAISE EXCEPTION 'FAIL: the Questor title wasn''t handed out with the badge';
    END IF;
    RAISE NOTICE 'ok: the Questor badge hands out its title';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
