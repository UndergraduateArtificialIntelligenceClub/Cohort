-- Six rarities in the shop instead of four, the themes sorted into them by hand, and the Gilded theme taken out. Run
-- after 20270102150000_westlake_theme.sql. Safe to run twice.
--
-- Why: the shop is now laid out in a section for each rarity, rarest first (frontend/src/pages/Rewards.tsx), so the
-- labels decide what sits next to what. Nearly every pattern theme had come out Legendary by the price rule in
-- 20261218100000_rarity_drops_display_names.sql, which made the label mean nothing. Two new tiers, Uncommon (below
-- Rare) and Mythical (above Legendary), and the themes placed by the team:
--
--   Uncommon   the solid colors: Matcha, Ocean, Sakura, Lavender, Sunset
--   Rare       Floral, West Lake
--   Epic       Chrome, Heavenly (and Snowfall, the finals drop, as before)
--   Legendary  Stardust
--   Mythical   Storm, First Love, Bat Flock
--
-- Rarity is still only a label: it never changes what an item does, and no price changes here. Every other item
-- keeps its rarity. RARITIES in frontend/src/lib/shop.ts lists the same six as the CHECK below; change them together.
--
-- Gilded (theme-gold) is taken out for good, the way Mono was (20261230140000_remove_mono_theme.sql): anyone who
-- bought it gets back exactly what they paid, as a 'refund' row in their coin history; deleting the item takes it out
-- of owned_items (ON DELETE CASCADE), and anyone wearing it goes back to the default look (equipped_items.theme is
-- ON DELETE SET NULL).
--
-- The older theme migrations set their theme's rarity when they run (ON CONFLICT ... DO UPDATE), so running one of
-- them again puts its old label back: run this one again after it.

BEGIN;

ALTER TABLE public.shop_items DROP CONSTRAINT IF EXISTS shop_items_rarity_check;
ALTER TABLE public.shop_items ADD CONSTRAINT shop_items_rarity_check
    CHECK (rarity IN ('common', 'uncommon', 'rare', 'epic', 'legendary', 'mythical'));

UPDATE public.shop_items SET rarity = 'uncommon'
WHERE id IN ('theme-matcha', 'theme-ocean', 'theme-sakura', 'theme-lavender', 'theme-sunset');

UPDATE public.shop_items SET rarity = 'rare' WHERE id IN ('theme-floral', 'theme-westlake');

UPDATE public.shop_items SET rarity = 'epic' WHERE id IN ('theme-chrome', 'theme-heavenly');

UPDATE public.shop_items SET rarity = 'legendary' WHERE id = 'theme-stardust';

UPDATE public.shop_items SET rarity = 'mythical' WHERE id IN ('theme-storm', 'theme-firstlove', 'theme-batflock');

-- What each owner paid, from their purchase row (the price may have changed since). One refund per person per item
-- (the ledger's UNIQUE (user_id, reason, ref)), so running this twice pays once.
INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
SELECT o.user_id, coalesce(-p.amount, 0), 'refund', o.item_id
FROM public.owned_items o
LEFT JOIN public.coin_ledger p ON p.user_id = o.user_id AND p.reason = 'purchase' AND p.ref = o.item_id
WHERE o.item_id = 'theme-gold' AND coalesce(-p.amount, 0) > 0
ON CONFLICT (user_id, reason, ref) DO NOTHING;

DELETE FROM public.shop_items WHERE id = 'theme-gold';

COMMIT;
