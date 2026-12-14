-- The Arcane theme in the shop. Run after 20270103110000_price_by_rarity_trim_shop.sql. Safe to run twice.
--
-- The darkest navy, marbled with cracked veins of arcane blue that light pulses through all the time, and a surge of
-- it out across the stone now and then and from every big tick. Like every theme it only changes how the app looks for
-- the person wearing it (public/skins/arcane.css; same id as its item in frontend/src/lib/shop.ts). It's dark only,
-- like Storm and Bat Flock (lib/theme.ts), and the stone is components/ArcaneSky.tsx. Legendary, next to
-- Stardust, a step below the Mythical moving themes (Storm, First Love, Bat Flock); its price comes from that
-- (rarity_price(), set by the trigger in 20270103110000_price_by_rarity_trim_shop.sql), so the 900 here is only what
-- the trigger would put anyway.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-arcane', 'theme', 900, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
