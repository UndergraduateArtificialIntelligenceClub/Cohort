-- The "Plan your day" starter quest stays done after the day ends. Run after 20261231150000_storm_theme.sql. Safe to
-- run twice.
--
-- It used to count the to-dos on someone's Today list right now. The app deletes ticked to-dos once their Edmonton
-- day ends (lib/todos.ts), so someone who planned and finished their day, then came back the next day to claim it,
-- found the quest undone again. It now counts the planner log (planner_activity, from
-- 20261220100000_fair_quests_solid_rare.sql), which keeps a "planned" row when a ticked to-do is cleared away and
-- drops it only when a to-do that was never done is deleted, the same way the weekly planner quests count. Anyone it
-- already happened to can claim it now. A to-do still on Today counts too, as before.
--
-- Everything else in starter_quest_progress() is the same as in 20261219100000_starter_quests.sql.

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
        WHEN 'plan-today' THEN greatest(
            (SELECT count(*) FROM public.planner_activity a WHERE a.user_id = p_user AND a.kind = 'planned'),
            (SELECT count(*) FROM public.todos t WHERE t.user_id = p_user AND t.list = 'today'))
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
