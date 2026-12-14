-- The Shirayuki theme in the shop. Run after 20270103110000_price_by_rarity_trim_shop.sql. Safe to run twice.
--
-- Ribbons of icy silk sweeping over a frozen lake at night, with snow hanging in the air. Like every theme it only
-- changes how the app looks for the person wearing it (public/skins/shirayuki.css; same id as its item in
-- frontend/src/lib/shop.ts). It's dark only (lib/theme.ts), and the night is components/ShirayukiSky.tsx. It's still
-- until you scroll or tick something, which sets the snow falling and the ribbons rippling until they come to rest,
-- or sends a frost bloom out from the checkmark, so it's Legendary, like Aurora and Moonstone, the other themes that
-- move only when you do. Mythical is for the themes that move all the time. Its price comes from that
-- (rarity_price(), set by the trigger in 20270103110000_price_by_rarity_trim_shop.sql), so the 900 here is only
-- what the trigger would put anyway.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-shirayuki', 'theme', 900, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
