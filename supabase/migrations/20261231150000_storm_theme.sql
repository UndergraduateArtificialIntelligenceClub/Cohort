-- The Storm theme in the shop. Run after 20261231120000_heavenly_theme.sql. Safe to run twice.
--
-- A thunderstorm at night in gunmetal teal, with lightning that strikes every few seconds and onto big ticks. Like
-- every theme it only changes how the app looks for the person wearing it (public/skins/storm.css; same id as its
-- item in frontend/src/lib/shop.ts). It's dark only, like Stardust: the app goes dark while it's on, whatever the
-- account menu says (lib/theme.ts), and its lightning is components/StormSky.tsx. Priced with Chrome, the other
-- theme with rendered art, which makes it legendary by the rarity rule in
-- 20261218100000_rarity_drops_display_names.sql (600 or more).

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-storm', 'theme', 800, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
