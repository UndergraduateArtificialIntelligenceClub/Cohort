-- The Sincerely theme in the shop. Run after 20270103110000_price_by_rarity_trim_shop.sql. Safe to run twice.
--
-- Clear, shallow water on a bright day, painted like an anime background: clouds lie on it, cherry petals and a
-- sealed letter float by, and the sun's net of light shimmers on the pebbles. Like every theme it only changes how
-- the app looks for the person wearing it (public/skins/sincerely.css; same id as its item in
-- frontend/src/lib/shop.ts). It's light only (lib/theme.ts), and the water is components/SincerelySky.tsx. It moves
-- all the time, like First Love's sea and Storm's sky, so it's Mythical like them (Legendary is for the themes that
-- move only when you do). Its price comes from that (rarity_price(), set by the trigger in
-- 20270103110000_price_by_rarity_trim_shop.sql), so the 1200 here is only what the trigger would put anyway.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-sincerely', 'theme', 1200, NULL, 'mythical', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
