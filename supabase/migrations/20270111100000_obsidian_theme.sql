-- The Obsidian theme in the shop. Run after 20270103110000_price_by_rarity_trim_shop.sql. Safe to run twice.
--
-- Polished volcanic glass, knapped into shell-shaped flake scars that meet in sharp ridges, under studio lights. Like
-- every theme it only changes how the app looks for the person wearing it (public/skins/obsidian.css; same id as its
-- item in frontend/src/lib/shop.ts). It's dark only (lib/theme.ts), and the glass is components/ObsidianSky.tsx. It's
-- still until you scroll, point or tick something, which slides the light across the glass and runs white lines
-- along its ridges, so it's Legendary, like Moonstone, Aurora and Stardust, the other themes that move only when you
-- do. Mythical is for the themes that move all the time. Its price comes from that (rarity_price(), set by the
-- trigger in 20270103110000_price_by_rarity_trim_shop.sql), so the 900 here is only what the trigger would put anyway.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-obsidian', 'theme', 900, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
