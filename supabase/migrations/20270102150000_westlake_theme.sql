-- The West Lake theme in the shop. Run after 20270102143000_first_love_theme.sql. Safe to run twice.
--
-- A misty lake in the rain, painted like a Chinese ink landscape: peaks fading into mist, a pagoda on a far hill, a
-- pavilion with a lantern lit inside out on the water, lotus and willow. Like every theme it only changes how the app
-- looks for the person wearing it (public/skins/westlake.css; same id as its item in frontend/src/lib/shop.ts). It's
-- light only, like Chrome and Heavenly (lib/theme.ts), and still: nothing moves. Priced with Heavenly and Chrome, the
-- other painted themes, which makes it legendary by the rarity rule in 20261218100000_rarity_drops_display_names.sql
-- (600 or more).

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-westlake', 'theme', 800, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
