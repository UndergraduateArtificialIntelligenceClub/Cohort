-- Gentler coin and quest rules, after 20261220100000_fair_quests_solid_rare.sql. Run after it (and after any
-- 20261221* migrations). Safe to run twice.
--
-- 1. First days on Cohort: in someone's first 3 days (the Edmonton day they signed up and the 2 after), a tick pays
--    and counts for the school quests even if the deadline was added that same day. Someone who just joined uploads
--    their syllabus and ticks off what they've already done, and should see coins for it. Everyone else still
--    needs the deadline on their calendar before the day they tick it. It still has to be saved before its due
--    day, as always. public.counts_for_rewards() now takes the person, to know when they joined.
-- 2. A claimed quest stays claimed. Undoing something it counted (unticking, deleting, cancelling a session) no
--    longer takes the quest back: recheck_quests() and its triggers are gone. Unticking or deleting a deadline
--    still takes back what the tick itself paid, as before.
-- 3. "Tick off 5 things in your planner" counts every tick again, not at most 3 a day.

-- ---------------------------------------------------------------------------------------------------
-- 1. Which ticks count, now knowing when the person joined
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.counts_for_rewards(p_user UUID, p_created TIMESTAMPTZ, p_done_at TIMESTAMPTZ, p_date DATE)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.edmonton_day(p_created) < p_date
       AND (
           -- On the calendar before the day it was ticked
           public.edmonton_day(p_created) < public.edmonton_day(coalesce(p_done_at, now()))
           -- or ticked in the person's first 3 days on Cohort
           OR EXISTS (
               SELECT 1 FROM auth.users u
               WHERE u.id = p_user
                 AND public.edmonton_day(coalesce(p_done_at, now())) <= public.edmonton_day(u.created_at) + 2
           )
       );
$$;

-- It says when someone joined, so only the database's own functions call it
REVOKE EXECUTE ON FUNCTION public.counts_for_rewards(UUID, TIMESTAMPTZ, TIMESTAMPTZ, DATE) FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 2. Claimed quests stay claimed
-- ---------------------------------------------------------------------------------------------------

DROP TRIGGER IF EXISTS study_sessions_recheck_quests ON public.study_sessions;
DROP TRIGGER IF EXISTS study_session_rsvps_recheck_quests ON public.study_session_rsvps;
DROP FUNCTION IF EXISTS public.sessions_recheck_quests();

-- Ticking deadlines: same as in 20261220100000_fair_quests_solid_rare.sql, without the quest recheck, and with
-- the first-days rule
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
    -- Unticked: the coins for the tick go back (a quest it helped finish stays claimed)
    IF OLD.done AND NOT NEW.done THEN
        DELETE FROM public.coin_ledger WHERE user_id = NEW.user_id AND reason = 'deadline' AND ref = NEW.id::text;
        RETURN NEW;
    END IF;
    IF NOT (NEW.done AND NOT OLD.done) OR NEW.personal THEN
        RETURN NEW;
    END IF;
    -- On time, saved before the day it's due, and before today unless it's the person's first days
    IF NOT public.on_time(NEW.done, NEW.done_at, NEW.date, NEW.category, NEW.title, NEW.time)
       OR NOT public.counts_for_rewards(NEW.user_id, NEW.created_at, NEW.done_at, NEW.date) THEN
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

-- Deleting a deadline ticked in the last 14 days still takes back its tick; no quest recheck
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
    RETURN OLD;
END;
$$;

-- The planner log: same as before, without the quest recheck
CREATE OR REPLACE FUNCTION public.todos_log_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        -- The app clearing yesterday's ticked to-dos keeps the log. Deleting one that was never done takes its
        -- "planned" back (from progress; a quest already claimed stays claimed).
        IF OLD.done_at IS NULL THEN
            DELETE FROM public.planner_activity WHERE todo_id = OLD.id;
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
    END IF;
    RETURN NEW;
END;
$$;

DROP FUNCTION IF EXISTS public.recheck_quests(UUID);

-- ---------------------------------------------------------------------------------------------------
-- 3. Quest progress: same as in 20261220100000_fair_quests_solid_rare.sql, with the first-days rule and every
-- planner tick counted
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
              AND public.counts_for_rewards(p_user, d.created_at, d.done_at, d.date))
        WHEN 'on-time-5' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.done_at) BETWEEN p_week AND p_week + 6
              AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time)
              AND public.counts_for_rewards(p_user, d.created_at, d.done_at, d.date))
        WHEN 'early-1' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.done_at) BETWEEN p_week AND p_week + 6
              AND public.edmonton_day(d.done_at) <= d.date - 3
              AND public.counts_for_rewards(p_user, d.created_at, d.done_at, d.date))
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
            SELECT count(*) FROM public.planner_activity a
            WHERE a.user_id = p_user AND a.kind = 'ticked' AND a.day BETWEEN p_week AND p_week + 6)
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

-- The old form without the person, now used by nothing
DROP FUNCTION IF EXISTS public.counts_for_rewards(TIMESTAMPTZ, TIMESTAMPTZ, DATE);
