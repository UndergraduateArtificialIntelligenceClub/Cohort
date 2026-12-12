-- Prices follow rarity, and the shop loses name fonts, confetti and the three plain frames. Run after
-- 20270103100000_shop_rarity_tiers.sql. Safe to run twice.
--
-- 1. One price per rarity, so the label tells you the price: Common 100, Uncommon 200, Rare 400, Epic 600,
--    Legendary 900, Mythical 1200 (public.rarity_price()). A trigger sets every item's price from its rarity
--    whenever it's added or changed, so a new item can't be priced off the ladder, and an older migration run again
--    can't put an old price back. Earned-only items stay at 0: you get them with their badge, not coins.
--    A few items that aren't themes move tier so their new price makes sense next to the rest: every app font is
--    Uncommon (a whole-app font costs the same as a solid theme), Flame is Epic, Prism and Orbit Legendary, and the
--    titles a badge unlocks go Uncommon to Epic by how hard their badge is.
--    Anyone who paid more for something than it costs now gets the difference back, as a 'refund' row in their coin
--    history ("Refund: an item got cheaper", ref '<item>:price-20270103', so it pays once). Nobody pays more for
--    what they already own.
--
-- 2. Taken out, refunded like Mono and Gilded (everyone who bought one gets back exactly what they paid; wearing one
--    goes back to the default look, since equipped_items' columns are ON DELETE SET NULL):
--      - name fonts: two "font" tabs (app and name) confused people, and a name font on top of a name color and a
--        title made chats noisy
--      - confetti: only you saw it, and only on big ticks, so it was the weakest thing in the shop. Big ticks still
--        throw the app's own confetti.
--      - the Ring, Stitched and Double frames: a flat ring around a picture looked cheap. The special frames stay.
--    The 'font' and 'confetti' kinds and equipped_items' columns stay, so an older copy of the app still loads; there
--    is just nothing left to wear in them.
--
-- 3. The Questor badge (quests-10) came with Sparkles confetti. It comes with a title now, "Side quest enjoyer",
--    earned only, handed out by sync_rewards() like every badge item (including to anyone who already has it).

BEGIN;

-- ---------------------------------------------------------------------------------------------------
-- 1. Prices from rarity
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rarity_price(p_rarity TEXT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE p_rarity
        WHEN 'common' THEN 100
        WHEN 'uncommon' THEN 200
        WHEN 'rare' THEN 400
        WHEN 'epic' THEN 600
        WHEN 'legendary' THEN 900
        WHEN 'mythical' THEN 1200
    END;
$$;

UPDATE public.shop_items SET rarity = 'uncommon' WHERE kind = 'app_font';
UPDATE public.shop_items SET rarity = 'rare' WHERE id IN ('frame-glow', 'frame-frost');
UPDATE public.shop_items SET rarity = 'epic' WHERE id IN ('frame-gold', 'frame-flame');
UPDATE public.shop_items SET rarity = 'legendary' WHERE id IN ('frame-rainbow', 'frame-orbit');
UPDATE public.shop_items SET rarity = 'uncommon'
WHERE id IN ('title-syllabus-whisperer', 'title-finals-szn', 'title-group-chat-mvp', 'title-sticker-artist');
UPDATE public.shop_items SET rarity = 'rare' WHERE id IN ('title-early-bird', 'title-deadline-slayer');
UPDATE public.shop_items SET rarity = 'epic' WHERE id = 'title-unstoppable';

-- The difference back for anyone who paid more than the new price (purchase rows are negative)
INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
SELECT o.user_id, -p.amount - public.rarity_price(s.rarity), 'refund', s.id || ':price-20270103'
FROM public.owned_items o
JOIN public.shop_items s ON s.id = o.item_id
JOIN public.coin_ledger p ON p.user_id = o.user_id AND p.reason = 'purchase' AND p.ref = o.item_id
WHERE NOT s.earned_only
  AND s.kind NOT IN ('font', 'confetti')
  AND s.id NOT IN ('frame-ring', 'frame-dashed', 'frame-double')
  AND -p.amount > public.rarity_price(s.rarity)
ON CONFLICT (user_id, reason, ref) DO NOTHING;

CREATE OR REPLACE FUNCTION public.shop_item_price_from_rarity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- An unknown rarity keeps the price it was given, so shop_items_rarity_check is what refuses it
    NEW.price := CASE WHEN NEW.earned_only THEN 0 ELSE coalesce(public.rarity_price(NEW.rarity), NEW.price) END;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shop_items_price_from_rarity ON public.shop_items;
CREATE TRIGGER shop_items_price_from_rarity
    BEFORE INSERT OR UPDATE ON public.shop_items
    FOR EACH ROW EXECUTE FUNCTION public.shop_item_price_from_rarity();

-- Fires the trigger on every row
UPDATE public.shop_items SET price = price;

-- ---------------------------------------------------------------------------------------------------
-- 2. Name fonts, confetti and the plain frames leave
-- ---------------------------------------------------------------------------------------------------

-- What each owner paid, from their purchase row (one refund per person per item, so running this twice pays once)
INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
SELECT o.user_id, -p.amount, 'refund', o.item_id
FROM public.owned_items o
JOIN public.shop_items s ON s.id = o.item_id
JOIN public.coin_ledger p ON p.user_id = o.user_id AND p.reason = 'purchase' AND p.ref = o.item_id
WHERE (s.kind IN ('font', 'confetti') OR s.id IN ('frame-ring', 'frame-dashed', 'frame-double'))
  AND -p.amount > 0
ON CONFLICT (user_id, reason, ref) DO NOTHING;

DELETE FROM public.shop_items
WHERE kind IN ('font', 'confetti') OR id IN ('frame-ring', 'frame-dashed', 'frame-double');

-- ---------------------------------------------------------------------------------------------------
-- 3. The Questor badge's new reward
-- ---------------------------------------------------------------------------------------------------

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('title-side-quest', 'title', 0, 'quests-10', 'epic', NULL, NULL, true)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;

-- Hand it out now to anyone who already has the badge, so nobody waits for a visit
INSERT INTO public.owned_items (user_id, item_id)
SELECT b.user_id, 'title-side-quest' FROM public.user_badges b WHERE b.badge = 'quests-10'
ON CONFLICT ON CONSTRAINT owned_items_pkey DO NOTHING;

COMMIT;
