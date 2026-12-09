-- The Stardust theme in the shop. Run after 20261228110000_review_own_bug_reports.sql. Safe to run twice.
--
-- Black frosted glitter, from a blue aventurine watch dial and a sandblasted black case. Like every theme it only
-- changes how the app looks for the person wearing it (index.css, :root[data-skin="stardust"]; same id as its item
-- in frontend/src/lib/shop.ts). It's the one theme with no light version: the app goes dark while it's on, whatever
-- the account menu says (lib/theme.ts), and its glitter glints as the page moves (components/StardustShine.tsx).
-- Priced with Floral, the other detailed pattern theme, which makes it legendary by the rarity rule in
-- 20261218100000_rarity_drops_display_names.sql (600 or more).

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-stardust', 'theme', 700, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
