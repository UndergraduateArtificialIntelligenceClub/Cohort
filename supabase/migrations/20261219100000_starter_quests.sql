-- Starter quests: six one-time quests for getting going on Cohort (add a course, finish something on time, plan a
-- day, pick a picture, find a classmate, say hi), shown on the Quests tab above the weekly ones until they're all
-- claimed. Run after 20261218100000_rarity_drops_display_names.sql. Safe to run twice.
--
-- Same rules as the weekly quests in 20261216130000_coins_quests_badges.sql: progress is counted from what people
-- actually did, so there's nothing to fake, and only claim_starter_quest() pays, once each (coin_ledger's reason
-- 'starter', ref = the quest's key). Like a tick, "finish something on time" only counts a school deadline that was
-- saved before the day it's due and ticked on time (public.on_time()), so adding something and ticking it straight
-- away doesn't count. Personal items never count. People who've used Cohort a while can claim the ones they've
-- already done.
-- Same keys, goals and rewards as STARTER_QUESTS in frontend/src/lib/coins.ts; change them together.

ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_reason_check;
ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_reason_check
    CHECK (reason IN ('deadline', 'streak', 'planner', 'quest', 'badge', 'welcome', 'purchase', 'starter'));

-- In the order they're shown: the calendar first, since that's what Cohort is for
CREATE OR REPLACE FUNCTION public.starter_quest_pool()
RETURNS TABLE (key TEXT, goal INT, reward INT, ord INT)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    VALUES
        ('add-course', 1, 30, 1),
        ('first-on-time', 1, 25, 2),
        ('plan-today', 1, 20, 3),
        ('pick-picture', 1, 15, 4),
        ('find-classmate', 1, 30, 5),
        ('say-hi', 1, 15, 6);
$$;

-- How far someone is on one starter quest, ever
CREATE OR REPLACE FUNCTION public.starter_quest_progress(p_user UUID, p_key TEXT)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_key
        WHEN 'add-course' THEN (
            SELECT count(*) FROM public.deadlines d WHERE d.user_id = p_user AND NOT d.personal)
        WHEN 'first-on-time' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.created_at) < d.date
              AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time))
        WHEN 'plan-today' THEN (
            SELECT count(*) FROM public.todos t WHERE t.user_id = p_user AND t.list = 'today')
        WHEN 'pick-picture' THEN (
            SELECT count(*) FROM public.profiles p
            WHERE p.user_id = p_user AND (p.avatar_emoji IS NOT NULL OR p.avatar_photo IS NOT NULL))
        WHEN 'find-classmate' THEN (
            -- A study buddy or a friend, even one whose chat has since ended
            SELECT count(*) FROM public.study_matches m WHERE p_user IN (m.user_a, m.user_b))
        WHEN 'say-hi' THEN (
            SELECT count(*) FROM public.study_messages m WHERE m.sender = p_user)
        ELSE 0
    END::int;
$$;

REVOKE EXECUTE ON FUNCTION public.starter_quest_progress(UUID, TEXT) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_starter_quests()
RETURNS TABLE (key TEXT, goal INT, reward INT, progress INT, claimed BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT q.key, q.goal, q.reward,
           least(public.starter_quest_progress(auth.uid(), q.key), q.goal),
           EXISTS (
               SELECT 1 FROM public.coin_ledger c
               WHERE c.user_id = auth.uid() AND c.reason = 'starter' AND c.ref = q.key
           )
    FROM public.starter_quest_pool() q
    WHERE auth.uid() IS NOT NULL
    ORDER BY q.ord;
$$;

CREATE OR REPLACE FUNCTION public.claim_starter_quest(p_key TEXT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    quest RECORD;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    SELECT * INTO quest FROM public.my_starter_quests() q WHERE q.key = p_key;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That isn''t a starter quest.';
    END IF;
    IF quest.progress < quest.goal THEN
        RAISE EXCEPTION 'Not done yet.';
    END IF;
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
    VALUES (me, quest.reward, 'starter', p_key)
    ON CONFLICT (user_id, reason, ref) DO NOTHING;
    RETURN public.coin_balance(me);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.starter_quest_pool(), public.my_starter_quests(), public.claim_starter_quest(TEXT)
    FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_starter_quests(), public.claim_starter_quest(TEXT) TO authenticated;
