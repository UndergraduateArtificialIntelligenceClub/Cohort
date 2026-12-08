-- New app fonts that look different from each other, and a cursive name font. Run after
-- 20261223100000_tick_payout_badges.sql. Safe to run twice.
--
-- Four of the five app fonts looked almost the same as each other and as Geist, the app's own font: Inter, IBM Plex
-- Sans, Atkinson Hyperlegible and (a little less) Space Grotesk. Inter and IBM Plex Sans stop being sold, the same way
-- a limited drop ends (sold_until, 20261218100000_rarity_drops_display_names.sql): whoever bought one keeps it and
-- can still wear it, nobody else can buy it. Two that look nothing alike take their place, and both stay easy to read
-- in a calendar and a chat at small sizes, the rule for app fonts (20261217100000_app_fonts_floral.sql):
--   app-font-nunito   Nunito: soft, rounded letters
--   app-font-playpen  Playpen Sans: handwriting, made to be easy to read for people learning to read
-- A joined-up cursive isn't sold as an app font, because it's hard to read in a calendar; it's a name font instead,
-- where it's only ever a few words:
--   font-script       Script (Dancing Script)
-- The names, families and previews are ITEMS in frontend/src/lib/shop.ts, same ids.

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('app-font-nunito', 'app_font', 200, NULL, 'rare', NULL, NULL, false),
    ('app-font-playpen', 'app_font', 250, NULL, 'rare', NULL, NULL, false),
    ('font-script', 'font', 250, NULL, 'rare', NULL, NULL, false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;

-- No longer sold. COALESCE keeps the first date it stopped, so running this again changes nothing.
UPDATE public.shop_items
SET sold_until = COALESCE(sold_until, '2026-12-08 00:00:00 America/Edmonton')
WHERE id IN ('app-font-inter', 'app-font-plex');
