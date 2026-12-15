-- The Nocturne theme in the shop. Run after 20270103110000_price_by_rarity_trim_shop.sql. Safe to run twice.
--
-- Downtown at night from the pavement, looking straight up, in black and white, from a photo: dark towers running to
-- one point overhead, a few floors lit, a small moon behind broken cloud. Like every theme it only changes how the
-- app looks for the person wearing it (public/skins/nocturne.css; same id as its item in
-- frontend/src/lib/shop.ts). It's dark only (lib/theme.ts), and the night is components/NocturneSky.tsx. It's
-- still until you scroll, point or tick something, which walks the camera, pushes the cloud along and switches
-- windows on, so it's Legendary, like Obsidian, Moonstone, Aurora and Stardust, the other themes that move only when
-- you do. Mythical is for the themes that move all the time. Its price comes from that (rarity_price(), set by the
-- trigger in 20270103110000_price_by_rarity_trim_shop.sql), so the 900 here is only what the trigger would put anyway.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-nocturne', 'theme', 900, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
