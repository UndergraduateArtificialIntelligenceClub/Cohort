-- The Bat Flock theme in the shop. Run after 20261231150000_storm_theme.sql. Safe to run twice.
--
-- A violet night: near-black with violet light, and every 30 to 60 seconds a flock of bats flies across behind the
-- page. Like every theme it only changes how the app looks for the person wearing it (public/skins/batflock.css;
-- same id as its item in frontend/src/lib/shop.ts). Dark only, like Stardust (lib/theme.ts), and the flock is
-- components/BatFlockSky.tsx. Priced between Stardust (700) and Chrome (800), which makes it legendary by the rarity
-- rule in 20261218100000_rarity_drops_display_names.sql (600 or more).

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-batflock', 'theme', 750, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
