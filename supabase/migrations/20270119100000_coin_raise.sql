-- Weekly quests pay about 1.5 times what they did, and the welcome gift goes from 50 to 100 (decided 2026-12-22).
-- Run after 20270116100000_course_links.sql. Safe to run twice.
--
-- The numbers were set when the shop was small. It now has 24 themes, and the ones people want are 900 and 1200.
-- With this term's real workloads (about 43 school deadlines, 7 of them exams, for a full course load) someone who
-- finishes half the weekly quests made about 115 coins a week, 8 weeks to a Legendary. Now it's about 145, 6 weeks.
-- Everything in the shop is still far more than a term's coins, on purpose.
--
-- Why quests and not ticks: there are only three quests a week, each pays once, and they're for using Cohort. Ticks
-- stay at 10 and 25, because their daily and weekly limits (tick_payout()) are built around those numbers.
-- Why 100: with "First steps" and the easy starter quests it's enough for a first 200-coin theme on the first day.
--
-- Everyone who already got the 50 is brought up to 100, so joining early isn't worth less. Quests already claimed
-- keep what they paid. Same numbers as COIN_RULES in frontend/src/lib/coins.ts; change them together.

CREATE OR REPLACE FUNCTION public.quest_pool()
RETURNS TABLE (key TEXT, kind TEXT, goal INT, reward INT)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    VALUES
        ('on-time-3', 'school', 3, 60),
        ('on-time-5', 'school', 5, 100),
        ('early-1', 'school', 1, 60),
        ('exam-prep', 'school', 1, 75),
        ('plan-3-days', 'plan', 3, 45),
        ('clear-plan', 'plan', 1, 50),
        ('plan-5-things', 'plan', 5, 45),
        ('send-stickers', 'social', 3, 40),
        ('make-sticker', 'social', 1, 45),
        ('share-deadline', 'social', 1, 40),
        ('plan-session', 'social', 1, 70),
        ('join-session', 'social', 1, 50);
$$;

-- Same as in 20261230150000_member_numbers_secret_badge.sql, with a welcome gift of 100
CREATE OR REPLACE FUNCTION public.sync_rewards()
RETURNS TABLE (badge TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    me UUID := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('cohort:rewards:' || me::text));
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES (me, 100, 'welcome', 'welcome')
    ON CONFLICT (user_id, reason, ref) DO NOTHING;

    RETURN QUERY
    WITH reached AS (
        SELECT p.badge FROM public.badge_progress(me) p WHERE p.progress >= p.goal
        UNION ALL
        SELECT s.badge FROM public.special_badge_progress(me) s WHERE s.progress >= s.goal
    ), added AS (
        INSERT INTO public.user_badges (user_id, badge)
        SELECT me, r.badge FROM reached r
        ON CONFLICT ON CONSTRAINT user_badges_pkey DO NOTHING
        RETURNING user_badges.badge
    ), paid AS (
        INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
        SELECT me, 50, 'badge', a.badge FROM added a
        ON CONFLICT (user_id, reason, ref) DO NOTHING
    )
    SELECT a.badge FROM added a;

    INSERT INTO public.owned_items (user_id, item_id)
    SELECT me, s.id
    FROM public.shop_items s
    JOIN public.user_badges b ON b.user_id = me AND b.badge = s.needs_badge
    WHERE s.earned_only
    ON CONFLICT ON CONSTRAINT owned_items_pkey DO NOTHING;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_rewards() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sync_rewards() TO authenticated;

-- The people who got 50. Only the gift itself (ref 'welcome'), never coins the team handed out by hand.
UPDATE public.coin_ledger SET amount = 100 WHERE reason = 'welcome' AND ref = 'welcome' AND amount = 50;
