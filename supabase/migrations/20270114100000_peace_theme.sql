-- The Peace theme in the shop. Run after 20270103110000_price_by_rarity_trim_shop.sql. Safe to run twice.
--
-- Someone asleep on their back in a wide meadow under a heavy sky, in black and white like a page of manga, with
-- everything on top of it black, white and grey. Like every theme it only changes how the app looks for the person
-- wearing it (public/skins/peace.css; same id as its item in frontend/src/lib/shop.ts), and it's dark only
-- (lib/theme.ts). It's painted and still, and a ticked deadline gets a breath of light across its row, so it's Epic,
-- like Darkroom, the other painting with one small thing that moves. Its price comes from that (rarity_price(), set
-- by the trigger in 20270103110000_price_by_rarity_trim_shop.sql), so the 600 here is only what the trigger would put
-- anyway.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-peace', 'theme', 600, NULL, 'epic', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
