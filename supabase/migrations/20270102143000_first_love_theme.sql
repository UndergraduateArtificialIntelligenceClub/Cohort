-- The First Love theme in the shop. Run after 20270101100000_batflock_theme.sql. Safe to run twice.
--
-- The last light on the sea: the low sun breaking into gold across the water, the shoreline washing in and out, the
-- far water in a soft lens blur, always moving behind the page (frontend/src/components/FirstLoveSky.tsx). It follows
-- the light/dark switch: golden hour in light mode, dusk in dark mode, one item. Like every theme it only changes how
-- the app looks for the person wearing it (public/skins/firstlove.css; same id as its item in
-- frontend/src/lib/shop.ts). 800 coins, like Heavenly and Storm, which makes it legendary by the rarity rule in
-- 20261218100000_rarity_drops_display_names.sql (600 or more).

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-firstlove', 'theme', 800, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
