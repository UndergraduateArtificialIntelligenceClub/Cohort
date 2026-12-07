-- App fonts in the shop, and the Floral theme. Run after 20261216140000_session_reminders.sql. Safe to run twice.
--
-- App fonts change the whole app's font for the person wearing one, like a theme: nobody else sees it, so it isn't
-- in conversation_flair(). Only fonts that stay easy to read at small sizes are sold as app fonts; the louder ones
-- (pixel, handwritten, poster) stay name fonts, where they're only ever a few words. The names, families and
-- previews are ITEMS in frontend/src/lib/shop.ts, same ids.
--
-- Floral is the first theme with a pattern instead of a flat color. Like every theme it changes only how the app
-- looks (index.css, :root[data-skin="floral"]).

-- A new kind of item: replace the kind CHECK from 20261216130000_coins_quests_badges.sql. Postgres named it itself,
-- so find it by what it checks.
DO $$
DECLARE
    c RECORD;
BEGIN
    FOR c IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.shop_items'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%'
    LOOP
        EXECUTE format('ALTER TABLE public.shop_items DROP CONSTRAINT %I', c.conname);
    END LOOP;
END $$;

ALTER TABLE public.shop_items ADD CONSTRAINT shop_items_kind_check
    CHECK (kind IN ('theme', 'frame', 'name_color', 'title', 'font', 'confetti', 'app_font'));

ALTER TABLE public.equipped_items
    ADD COLUMN IF NOT EXISTS app_font TEXT REFERENCES public.shop_items (id) ON DELETE SET NULL;

INSERT INTO public.shop_items (id, kind, price, needs_badge) VALUES
    ('app-font-inter', 'app_font', 200, NULL),
    ('app-font-plex', 'app_font', 200, NULL),
    ('app-font-grotesk', 'app_font', 250, NULL),
    ('app-font-atkinson', 'app_font', 200, NULL),
    ('app-font-literata', 'app_font', 300, NULL),
    ('theme-floral', 'theme', 700, NULL)
ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge;

-- Same as in 20261216130000_coins_quests_badges.sql, plus app_font
CREATE OR REPLACE FUNCTION public.equip_item(p_kind TEXT, p_item TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF p_kind NOT IN ('theme', 'frame', 'name_color', 'title', 'font', 'confetti', 'app_font') THEN
        RAISE EXCEPTION 'Unknown kind of item.';
    END IF;
    IF p_item IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.owned_items o JOIN public.shop_items s ON s.id = o.item_id
        WHERE o.user_id = me AND o.item_id = p_item AND s.kind = p_kind
    ) THEN
        RAISE EXCEPTION 'Buy it first.';
    END IF;
    INSERT INTO public.equipped_items (user_id) VALUES (me) ON CONFLICT (user_id) DO NOTHING;
    EXECUTE format('UPDATE public.equipped_items SET %I = $1, updated_at = now() WHERE user_id = $2', p_kind)
    USING p_item, me;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.equip_item(TEXT, TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.equip_item(TEXT, TEXT) TO authenticated;
