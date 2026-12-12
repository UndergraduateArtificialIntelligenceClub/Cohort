-- Tests for the six rarities and the themes' places in them: supabase/migrations/20270103100000_shop_rarity_tiers.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_shop_rarity_tiers.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

DO $$
DECLARE
    wrong TEXT;
BEGIN
    -- Each theme where the team put it
    SELECT string_agg(e.id || ' is ' || coalesce(s.rarity, 'missing') || ', not ' || e.rarity, '; ') INTO wrong
    FROM (VALUES
        ('theme-matcha', 'uncommon'), ('theme-ocean', 'uncommon'), ('theme-sakura', 'uncommon'),
        ('theme-lavender', 'uncommon'), ('theme-sunset', 'uncommon'),
        ('theme-floral', 'rare'), ('theme-westlake', 'rare'),
        ('theme-chrome', 'epic'), ('theme-heavenly', 'epic'), ('theme-snowfall', 'epic'),
        ('theme-stardust', 'legendary'),
        ('theme-storm', 'mythical'), ('theme-firstlove', 'mythical'), ('theme-batflock', 'mythical')
    ) AS e (id, rarity)
    LEFT JOIN public.shop_items s ON s.id = e.id
    WHERE s.rarity IS DISTINCT FROM e.rarity;
    IF wrong IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: %', wrong;
    END IF;
    RAISE NOTICE 'ok: every theme is in its tier';

    -- Gilded is gone
    IF EXISTS (SELECT 1 FROM public.shop_items WHERE id = 'theme-gold') THEN
        RAISE EXCEPTION 'FAIL: Gilded is still in the shop';
    END IF;
    RAISE NOTICE 'ok: Gilded is gone';

    -- Other items keep the rarity they had
    IF (SELECT rarity FROM public.shop_items WHERE id = 'title-night-owl') <> 'common'
       OR (SELECT rarity FROM public.shop_items WHERE id = 'frame-laurel') <> 'legendary'
       OR (SELECT rarity FROM public.shop_items WHERE id = 'name-glitch') <> 'legendary' THEN
        RAISE EXCEPTION 'FAIL: an item that isn''t a theme changed rarity';
    END IF;
    RAISE NOTICE 'ok: other items keep theirs';

    -- The two new tiers are allowed, and anything else still isn't
    UPDATE public.shop_items SET rarity = 'uncommon' WHERE id = 'title-night-owl';
    UPDATE public.shop_items SET rarity = 'mythical' WHERE id = 'title-night-owl';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FAIL: the test item is missing';
    END IF;
    BEGIN
        UPDATE public.shop_items SET rarity = 'ultra' WHERE id = 'title-night-owl';
        RAISE EXCEPTION 'FAIL: a made-up rarity was accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    RAISE NOTICE 'ok: six rarities, no more';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
