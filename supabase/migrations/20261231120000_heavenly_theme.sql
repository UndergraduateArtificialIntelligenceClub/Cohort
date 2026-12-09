-- The Heavenly theme in the shop. Run after 20261231110000_secret_glitch_name.sql. Safe to run twice.
--
-- Heavenly is a painted dawn sky: pink and cream clouds under a lavender sky with a crescent moon, soft rays of light
-- and a still lake that mirrors it (public/skins/heavenly.css; the painting is drawn by
-- frontend/scripts/make-heavenly.py). Like every theme it changes only how the app looks, and only for the person
-- wearing it. It's light only, like Chrome (PINNED in frontend/src/lib/theme.ts). Priced with Chrome, the other
-- painted theme, which makes it legendary by the rarity rule in 20261218100000_rarity_drops_display_names.sql (600 or
-- more). The name and swatch are ITEMS in frontend/src/lib/shop.ts, same id.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-heavenly', 'theme', 800, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
