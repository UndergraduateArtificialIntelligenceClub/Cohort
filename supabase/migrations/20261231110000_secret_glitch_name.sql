-- The secret badge's reward is a glitching name instead of a frame. Run after
-- 20261231100000_flair_founder_number.sql. Safe to run twice.
--
-- name-glitch is a name color, so it shows exactly where name colors do: in chats and profile popups, to people
-- sharing an active chat with the wearer (conversation_flair()). Earned only, Legendary, and never listed in the shop
-- to anyone who doesn't own it (secret in ITEMS, frontend/src/lib/shop.ts). sync_rewards() hands it to everyone with
-- the secret badge, including anyone who found it before this ran.
--
-- The Aura frame it replaces is deleted. Anyone who had the badge gets the name now, and anyone wearing the frame
-- wears the name instead (and no frame: equipped_items.frame is ON DELETE SET NULL).

BEGIN;

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('name-glitch', 'name_color', 0, 'secret', 'legendary', NULL, NULL, true)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;

-- Hand it out now to anyone who already has the badge, so nobody waits for a visit
INSERT INTO public.owned_items (user_id, item_id)
SELECT b.user_id, 'name-glitch' FROM public.user_badges b WHERE b.badge = 'secret'
ON CONFLICT ON CONSTRAINT owned_items_pkey DO NOTHING;

-- Anyone showing off the frame was showing off the secret: put the glitch name on them in its place (it replaces
-- their name color, which they can change back in the Locker)
UPDATE public.equipped_items SET name_color = 'name-glitch', updated_at = now()
WHERE frame = 'frame-aura'
  AND EXISTS (SELECT 1 FROM public.owned_items o WHERE o.user_id = equipped_items.user_id AND o.item_id = 'name-glitch');

DELETE FROM public.shop_items WHERE id = 'frame-aura';

COMMIT;
