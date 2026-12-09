-- The Chrome theme in the shop. Run after 20261228110000_review_own_bug_reports.sql. Safe to run twice.
--
-- Chrome is liquid silver: a rendered chrome picture behind the page, black-chrome buttons and chrome page titles
-- (index.css, :root[data-skin="chrome"]; the picture is drawn by frontend/scripts/make-chrome.py). Like every theme
-- it changes only how the app looks, and only for the person wearing it. It's the first theme that's one look in
-- light and dark mode alike (PINNED in frontend/src/lib/theme.ts). The name and swatch are ITEMS in
-- frontend/src/lib/shop.ts, same id.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('theme-chrome', 'theme', 800, NULL, 'legendary', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;
