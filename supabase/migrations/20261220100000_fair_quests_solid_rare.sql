-- Fairer coins and quests, and every solid-color theme is Rare. Run after 20261219100000_starter_quests.sql. Safe to
-- run twice.
--
-- People could farm coins and quests with made-up items: add "Lab" due tomorrow, tick it straight away (+10, and a
-- step on "Finish 3 on time"), claim, then delete it. Or add five to-dos, tick them, claim "Tick off 5 things". This
-- closes the cheap ways without making honest use any harder:
--
-- 1. A tick only pays, and only counts for the school quests, when the deadline was on the calendar before the day
--    it was ticked (and, as before, before the day it's due). Adding something and ticking it in one go earns
--    nothing. Same rule as the "Finish a deadline on time" starter quest. public.counts_for_rewards().
-- 2. Deleting a deadline ticked in the last 14 days takes back what the tick paid, like unticking it does. Only
--    recent ticks, so dropping a course mid-term doesn't take back coins earned weeks ago.
-- 3. Undoing what a quest counted takes the quest back if it no longer adds up, while that quest's week is still on:
--    unticking or deleting a deadline, unticking a to-do or deleting one that was never done, cancelling a session
--    you planned, or saying you're not going after all. public.recheck_quests().
-- 4. The planner quests count from planner_activity, a log that keeps what was planned and ticked. The app deletes
--    ticked to-dos when their day ends (loadTodos in frontend/src/lib/todos.ts), so counting the to-dos themselves
--    lost Monday's ticks on Tuesday. "Tick off 5 things" now counts at most 3 a day, so it means planning on more
--    than one day, and "Plan study time for an exam" only counts an exam that was on the calendar before the day it
--    was planned for.
--
-- Rarity is only a label (20261218100000_rarity_drops_display_names.sql), so making every solid theme Rare changes
-- nothing anyone owns or can do.

-- ---------------------------------------------------------------------------------------------------
-- Solid-color themes are all Rare (pattern themes keep theirs)
-- ---------------------------------------------------------------------------------------------------

UPDATE public.shop_items SET rarity = 'rare'
WHERE id IN ('theme-matcha', 'theme-ocean', 'theme-sakura', 'theme-lavender', 'theme-sunset', 'theme-mono', 'theme-gold');

-- ---------------------------------------------------------------------------------------------------
-- 1. Which ticks count
-- ---------------------------------------------------------------------------------------------------

-- Saved before the day it's due and before the day it was ticked (Edmonton days)
CREATE OR REPLACE FUNCTION public.counts_for_rewards(p_created TIMESTAMPTZ, p_done_at TIMESTAMPTZ, p_date DATE)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT public.edmonton_day(p_created) < p_date
       AND public.edmonton_day(p_created) < public.edmonton_day(coalesce(p_done_at, now()));
$$;

-- ---------------------------------------------------------------------------------------------------
-- 3. Taking a quest back when what it counted is undone (this week only)
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.recheck_quests(p_user UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    week DATE := date_trunc('week', public.edmonton_day(now()))::date;
BEGIN
    IF p_user IS NULL THEN
        RETURN;
    END IF;
    DELETE FROM public.coin_ledger c
    USING public.week_quests(week) q
    WHERE c.user_id = p_user AND c.reason = 'quest' AND c.ref = week::text || ':' || q.key
      AND public.quest_progress(p_user, q.key, week) < q.goal;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.recheck_quests(UUID) FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Ticking deadlines: same as in 20261216130000_coins_quests_badges.sql, with counts_for_rewards() and the recheck
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.deadlines_award_coins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    today DATE := public.edmonton_day(now());
    amount INT;
    streak INT;
    milestone INT;
BEGIN
    -- Unticked: the coins for it go back, and any quest this week it was part of if it no longer adds up
    IF OLD.done AND NOT NEW.done THEN
        DELETE FROM public.coin_ledger WHERE user_id = NEW.user_id AND reason = 'deadline' AND ref = NEW.id::text;
        PERFORM public.recheck_quests(NEW.user_id);
        RETURN NEW;
    END IF;
    IF NOT (NEW.done AND NOT OLD.done) OR NEW.personal THEN
        RETURN NEW;
    END IF;
    -- On time, and on the calendar before the day it's due and before today
    IF NOT public.on_time(NEW.done, NEW.done_at, NEW.date, NEW.category, NEW.title, NEW.time)
       OR NOT public.counts_for_rewards(NEW.created_at, NEW.done_at, NEW.date) THEN
        RETURN NEW;
    END IF;
    IF (
        SELECT count(*) FROM public.coin_ledger
        WHERE user_id = NEW.user_id AND reason = 'deadline' AND public.edmonton_day(created_at) = today
    ) >= 12 THEN
        RETURN NEW;
    END IF;

    amount := CASE WHEN NEW.category IN ('midterm', 'final') THEN 25 ELSE 10 END
            + CASE WHEN public.edmonton_day(coalesce(NEW.done_at, now())) <= NEW.date - 3 THEN 5 ELSE 0 END;
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
    VALUES (NEW.user_id, amount, 'deadline', NEW.id::text)
    ON CONFLICT (user_id, reason, ref) DO NOTHING;

    -- Streak milestones, once a term each
    SELECT s.streak INTO streak FROM public.streaks_for(ARRAY[NEW.user_id]) s;
    FOREACH milestone IN ARRAY ARRAY[5, 10, 25, 50, 100] LOOP
        IF streak >= milestone THEN
            INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
            SELECT NEW.user_id,
                   CASE milestone WHEN 5 THEN 25 WHEN 10 THEN 50 WHEN 25 THEN 100 WHEN 50 THEN 200 ELSE 400 END,
                   'streak', t.key || ':' || milestone
            FROM public.term_of(today) t
            ON CONFLICT (user_id, reason, ref) DO NOTHING;
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;

-- 2. Deleting a deadline ticked in the last 14 days takes back its tick, then rechecks this week's quests
CREATE OR REPLACE FUNCTION public.deadlines_take_back_coins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF OLD.done AND OLD.done_at IS NOT NULL AND OLD.done_at > now() - interval '14 days' THEN
        DELETE FROM public.coin_ledger WHERE user_id = OLD.user_id AND reason = 'deadline' AND ref = OLD.id::text;
    END IF;
    IF OLD.done THEN
        PERFORM public.recheck_quests(OLD.user_id);
    END IF;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS deadlines_take_back_coins ON public.deadlines;
CREATE TRIGGER deadlines_take_back_coins
AFTER DELETE ON public.deadlines
FOR EACH ROW EXECUTE FUNCTION public.deadlines_take_back_coins();

REVOKE EXECUTE ON FUNCTION public.deadlines_take_back_coins() FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 4. The planner log
-- ---------------------------------------------------------------------------------------------------

-- kind 'planned': put on the Today list (added there, or moved there from Later), on that Edmonton day.
-- kind 'ticked': ticked off, on that day. Kept when the app clears ticked to-dos away; removed when the tick is
-- undone, or when a to-do that was never done is deleted (so a made-up plan that's taken away doesn't count).
-- Nobody reads it directly; only quest_progress() does.
CREATE TABLE IF NOT EXISTS public.planner_activity (
    todo_id BIGINT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('planned', 'ticked')),
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    day DATE NOT NULL,
    deadline_id UUID,
    PRIMARY KEY (todo_id, kind)
);

CREATE INDEX IF NOT EXISTS planner_activity_user_day_idx ON public.planner_activity (user_id, day);

ALTER TABLE public.planner_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.planner_activity FROM anon, authenticated;

-- What was already there when this ran, so this week's progress doesn't drop
INSERT INTO public.planner_activity (todo_id, kind, user_id, day, deadline_id)
SELECT t.id, 'planned', t.user_id, public.edmonton_day(t.created_at), t.deadline_id
FROM public.todos t WHERE t.list = 'today'
ON CONFLICT (todo_id, kind) DO NOTHING;
INSERT INTO public.planner_activity (todo_id, kind, user_id, day, deadline_id)
SELECT t.id, 'ticked', t.user_id, public.edmonton_day(t.done_at), t.deadline_id
FROM public.todos t WHERE t.done_at IS NOT NULL
ON CONFLICT (todo_id, kind) DO NOTHING;

CREATE OR REPLACE FUNCTION public.todos_log_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        -- The app clearing yesterday's ticked to-dos keeps the log. Deleting one that was never done takes its
        -- "planned" back.
        IF OLD.done_at IS NULL THEN
            DELETE FROM public.planner_activity WHERE todo_id = OLD.id;
            PERFORM public.recheck_quests(OLD.user_id);
        END IF;
        RETURN OLD;
    END IF;
    IF NEW.list = 'today' AND (TG_OP = 'INSERT' OR OLD.list IS DISTINCT FROM 'today') THEN
        INSERT INTO public.planner_activity (todo_id, kind, user_id, day, deadline_id)
        VALUES (NEW.id, 'planned', NEW.user_id, public.edmonton_day(now()), NEW.deadline_id)
        ON CONFLICT (todo_id, kind) DO NOTHING;
    END IF;
    IF NEW.done_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.done_at IS NULL) THEN
        INSERT INTO public.planner_activity (todo_id, kind, user_id, day, deadline_id)
        VALUES (NEW.id, 'ticked', NEW.user_id, public.edmonton_day(NEW.done_at), NEW.deadline_id)
        ON CONFLICT (todo_id, kind) DO UPDATE SET day = EXCLUDED.day;
    ELSIF TG_OP = 'UPDATE' AND NEW.done_at IS NULL AND OLD.done_at IS NOT NULL THEN
        DELETE FROM public.planner_activity WHERE todo_id = NEW.id AND kind = 'ticked';
        PERFORM public.recheck_quests(NEW.user_id);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS todos_log_activity ON public.todos;
CREATE TRIGGER todos_log_activity
AFTER INSERT OR UPDATE OF list, done_at OR DELETE ON public.todos
FOR EACH ROW EXECUTE FUNCTION public.todos_log_activity();

REVOKE EXECUTE ON FUNCTION public.todos_log_activity() FROM public, anon, authenticated;

-- Cancelling a session you planned, or no longer going to someone's, can take back this week's session quests
CREATE OR REPLACE FUNCTION public.sessions_recheck_quests()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_TABLE_NAME = 'study_sessions' THEN
        IF NEW.cancelled_at IS NOT NULL AND OLD.cancelled_at IS NULL THEN
            PERFORM public.recheck_quests(NEW.created_by);
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE' THEN
        PERFORM public.recheck_quests(OLD.user_id);
        RETURN OLD;
    END IF;
    IF OLD.going AND NOT NEW.going THEN
        PERFORM public.recheck_quests(NEW.user_id);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_sessions_recheck_quests ON public.study_sessions;
CREATE TRIGGER study_sessions_recheck_quests
AFTER UPDATE OF cancelled_at ON public.study_sessions
FOR EACH ROW EXECUTE FUNCTION public.sessions_recheck_quests();

DROP TRIGGER IF EXISTS study_session_rsvps_recheck_quests ON public.study_session_rsvps;
CREATE TRIGGER study_session_rsvps_recheck_quests
AFTER UPDATE OF going OR DELETE ON public.study_session_rsvps
FOR EACH ROW EXECUTE FUNCTION public.sessions_recheck_quests();

REVOKE EXECUTE ON FUNCTION public.sessions_recheck_quests() FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Quest progress: same as in 20261216130000_coins_quests_badges.sql, except the school quests use
-- counts_for_rewards(), the planner ones read planner_activity, and a cancelled session doesn't count
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.quest_progress(p_user UUID, p_key TEXT, p_week DATE)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_key
        WHEN 'on-time-3' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.done_at) BETWEEN p_week AND p_week + 6
              AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time)
              AND public.counts_for_rewards(d.created_at, d.done_at, d.date))
        WHEN 'on-time-5' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.done_at) BETWEEN p_week AND p_week + 6
              AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time)
              AND public.counts_for_rewards(d.created_at, d.done_at, d.date))
        WHEN 'early-1' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.done_at) BETWEEN p_week AND p_week + 6
              AND public.edmonton_day(d.done_at) <= d.date - 3
              AND public.counts_for_rewards(d.created_at, d.done_at, d.date))
        WHEN 'exam-prep' THEN (
            -- A "Work on" for a midterm or final that was on the calendar before the day it was planned
            SELECT count(*) FROM public.planner_activity a
            JOIN public.deadlines d ON d.id = a.deadline_id
            WHERE a.user_id = p_user AND a.kind = 'planned' AND d.category IN ('midterm', 'final')
              AND a.day BETWEEN p_week AND p_week + 6
              AND public.edmonton_day(d.created_at) < a.day)
        WHEN 'plan-3-days' THEN (
            SELECT count(DISTINCT a.day) FROM public.planner_activity a
            WHERE a.user_id = p_user AND a.kind = 'planned' AND a.day BETWEEN p_week AND p_week + 6)
        WHEN 'clear-plan' THEN (
            SELECT count(*) FROM public.coin_ledger c
            WHERE c.user_id = p_user AND c.reason = 'planner'
              AND c.ref::date BETWEEN p_week AND p_week + 6)
        WHEN 'plan-5-things' THEN (
            -- At most 3 a day
            SELECT coalesce(sum(least(per_day.n, 3)), 0) FROM (
                SELECT count(*) AS n FROM public.planner_activity a
                WHERE a.user_id = p_user AND a.kind = 'ticked' AND a.day BETWEEN p_week AND p_week + 6
                GROUP BY a.day
            ) per_day)
        WHEN 'send-stickers' THEN (
            SELECT count(*) FROM public.study_messages m
            WHERE m.sender = p_user AND m.content_kind = 'sticker'
              AND public.edmonton_day(m.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'make-sticker' THEN (
            SELECT count(*) FROM public.stickers s
            WHERE s.owner = p_user AND public.edmonton_day(s.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'share-deadline' THEN (
            SELECT count(*) FROM public.study_messages m
            WHERE m.sender = p_user AND m.content_kind = 'deadline'
              AND public.edmonton_day(m.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'plan-session' THEN (
            SELECT count(*) FROM public.study_sessions s
            WHERE s.created_by = p_user AND s.cancelled_at IS NULL
              AND public.edmonton_day(s.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'join-session' THEN (
            SELECT count(*) FROM public.study_session_rsvps r
            JOIN public.study_sessions s ON s.id = r.session_id
            WHERE r.user_id = p_user AND r.going AND s.created_by IS DISTINCT FROM p_user AND s.cancelled_at IS NULL
              AND public.edmonton_day(r.updated_at) BETWEEN p_week AND p_week + 6)
        ELSE 0
    END::int;
$$;

REVOKE EXECUTE ON FUNCTION public.quest_progress(UUID, TEXT, DATE) FROM public, anon, authenticated;
