-- The First Love themes in the shop. Run after 20270101100000_batflock_theme.sql. Safe to run twice.
--
-- The last light on the sea: the low sun breaking into gold across the water, the shoreline washing in and out, the
-- far water in a soft lens blur, always moving behind the page (frontend/src/components/FirstLoveSky.tsx). Two
-- themes from the same water, sold separately: First Love at golden hour, light only, and First Love Dusk after the
-- sun has gone, dark only (lib/theme.ts). Like every theme they only change how the app looks for the person wearing
-- them (public/skins/firstlove.css and firstlove-dusk.css; same ids as their items in frontend/src/lib/shop.ts).
-- 800 coins each, like Heavenly and Storm, which makes them legendary by the rarity rule in
-- 20261218100000_rarity_drops_display_names.sql (600 or more).

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-firstlove', 'theme', 800, NULL, 'legendary', NULL, NULL, false),
    ('theme-firstlove-dusk', 'theme', 800, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
