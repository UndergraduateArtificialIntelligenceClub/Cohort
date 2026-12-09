-- Take the Mono theme out of the shop for good. Run after 20261229120000_stardust_theme.sql. Safe to run twice.
--
-- Why: Mono was a grey copy of the default look, and every solid theme needs a light and a dark version to keep up.
-- From now on new themes are one look (light only or dark only, PINNED in frontend/src/lib/theme.ts, like Chrome and
-- Stardust); the themes that already have both keep them.
--
-- Everyone who bought Mono gets back exactly what they paid, as a 'refund' row in their coin history, so nobody
-- loses coins. Deleting the item takes it out of owned_items (ON DELETE CASCADE), and anyone wearing it goes back to
-- the default look (equipped_items.theme is ON DELETE SET NULL).

BEGIN;

ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_reason_check;
ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_reason_check
    CHECK (reason IN ('deadline', 'streak', 'planner', 'quest', 'badge', 'welcome', 'purchase', 'starter', 'bug_report',
                      'refund'));

-- What each owner paid, from their purchase row (the price may have changed since). One refund per person per item
-- (the ledger's UNIQUE (user_id, reason, ref)), so running this twice pays once.
INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
SELECT o.user_id, coalesce(-p.amount, 0), 'refund', o.item_id
FROM public.owned_items o
LEFT JOIN public.coin_ledger p ON p.user_id = o.user_id AND p.reason = 'purchase' AND p.ref = o.item_id
WHERE o.item_id = 'theme-mono' AND coalesce(-p.amount, 0) > 0
ON CONFLICT (user_id, reason, ref) DO NOTHING;

DELETE FROM public.shop_items WHERE id = 'theme-mono';

COMMIT;
