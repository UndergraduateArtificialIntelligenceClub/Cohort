-- The Reading Room, Darkroom and Aurora themes in the shop. Run after 20270103110000_price_by_rarity_trim_shop.sql.
-- Safe to run twice.
--
-- Like every theme they only change how the app looks for the person wearing them (public/skins/<name>.css; same
-- ids as their items in frontend/src/lib/shop.ts), and all three are dark only (lib/theme.ts):
--   - Reading Room: a library after dark, shelves of old books under one green glass lamp. Painted and still, so
--     Rare, with the other still paintings (Floral, West Lake).
--   - Darkroom: a darkroom under the red safelight, prints drying on a line. Painted, and a ticked deadline
--     "develops" in a red wash, so Epic.
--   - Aurora: northern lights over a spruce treeline, drawn live (components/AuroraSky.tsx). Still until you scroll
--     or tick something, which sways the lights or sends a wave of light along them, so Legendary, like Stardust,
--     the other theme that moves only when you do. Mythical is for the themes that move all the time.
-- Prices come from rarity (rarity_price(), set by the trigger in 20270103110000_price_by_rarity_trim_shop.sql), so
-- the prices here are only what the trigger would put anyway: 400, 600 and 900.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-readingroom', 'theme', 400, NULL, 'rare', NULL, NULL, false),
    ('theme-darkroom', 'theme', 600, NULL, 'epic', NULL, NULL, false),
    ('theme-aurora', 'theme', 900, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
