-- One rule for what a tick pays, used for coins, badges and quests alike, and a way for the app to say why a tick
-- didn't pay. Run after 20261222100000_quest_first_days.sql. Safe to run twice.
--
-- Made-up deadlines could still earn more than honest use: added a day ahead, they paid 10 each up to 12 a day
-- (an honest busy week is about 15 ticks), a made-up "midterm" paid 25, and the badges counted every on-time tick
-- with none of the coin rules, so five made-up midterms ticked in one go earned "Exam survivor" and enough
-- made-up labs reached "Unstoppable" (which comes with the Laurel frame). The aim is that farming never beats just
-- using Cohort, while an honest student never runs into a rule:
--
-- 1. public.tick_payout(): the one place that decides what a tick pays, and if nothing, why. The coin trigger
--    pays what it says; my_tick_payout() lets the app explain a tick that paid nothing ("added today", "late",
--    "that's the 20 for this week").
-- 2. At most 20 paid ticks a week (Monday to Sunday, Edmonton), as well as the 12 a day there already were.
-- 3. A midterm or final pays as an exam (25) only if it was on the calendar a week before its date; otherwise it
--    pays like any deadline (10). Exams are in a syllabus or announced weeks ahead, so real ones always are.
-- 4. The deadline badges (On it, Locked in, Unstoppable, Early bird, Exam survivor) count with the same rules:
--    only ticks that could pay, at most 20 a week, and exams that were on the calendar a week ahead. Badges
--    already earned stay earned.
-- 5. "Plan study time for an exam" counts an exam that was on the calendar 3 days before the day it was planned.
--
-- Same rules as COIN_RULES in frontend/src/lib/coins.ts and the reasons in payoutLine() there.

-- ---------------------------------------------------------------------------------------------------
-- 1. What a tick pays
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tick_payout(d public.deadlines)
RETURNS TABLE (amount INT, reason TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    ticked DATE := public.edmonton_day(coalesce(d.done_at, now()));
    week DATE := date_trunc('week', public.edmonton_day(now()))::date;
    exam BOOLEAN;
BEGIN
    IF NOT d.done THEN
        RETURN QUERY SELECT 0, 'not-done'; RETURN;
    ELSIF d.personal THEN
        RETURN QUERY SELECT 0, 'personal'; RETURN;
    ELSIF NOT public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time) THEN
        RETURN QUERY SELECT 0, 'late'; RETURN;
    ELSIF public.edmonton_day(d.created_at) >= d.date THEN
        RETURN QUERY SELECT 0, 'added-on-due-day'; RETURN;
    ELSIF NOT public.counts_for_rewards(d.user_id, d.created_at, d.done_at, d.date) THEN
        RETURN QUERY SELECT 0, 'added-today'; RETURN;
    END IF;
    -- The limits count other paid ticks, so asking again after this one paid gives the same answer
    IF (SELECT count(*) FROM public.coin_ledger c
        WHERE c.user_id = d.user_id AND c.reason = 'deadline' AND c.ref <> d.id::text
          AND public.edmonton_day(c.created_at) = public.edmonton_day(now())) >= 12 THEN
        RETURN QUERY SELECT 0, 'daily-limit'; RETURN;
    END IF;
    IF (SELECT count(*) FROM public.coin_ledger c
        WHERE c.user_id = d.user_id AND c.reason = 'deadline' AND c.ref <> d.id::text
          AND public.edmonton_day(c.created_at) >= week) >= 20 THEN
        RETURN QUERY SELECT 0, 'weekly-limit'; RETURN;
    END IF;
    exam := d.category IN ('midterm', 'final') AND public.edmonton_day(d.created_at) <= d.date - 7;
    RETURN QUERY SELECT (CASE WHEN exam THEN 25 ELSE 10 END) + (CASE WHEN ticked <= d.date - 3 THEN 5 ELSE 0 END),
                        'paid';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.tick_payout(public.deadlines) FROM public, anon, authenticated;

-- For the line after a tick: what one of my deadlines paid, or why it didn't
CREATE OR REPLACE FUNCTION public.my_tick_payout(p_deadline UUID)
RETURNS TABLE (amount INT, reason TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    d public.deadlines;
    paid INT;
BEGIN
    SELECT * INTO d FROM public.deadlines x WHERE x.id = p_deadline AND x.user_id = auth.uid();
    IF NOT FOUND THEN
        RETURN;
    END IF;
    SELECT c.amount INTO paid FROM public.coin_ledger c
    WHERE c.user_id = d.user_id AND c.reason = 'deadline' AND c.ref = d.id::text;
    IF paid IS NOT NULL THEN
        RETURN QUERY SELECT paid, 'paid'; RETURN;
    END IF;
    RETURN QUERY SELECT 0, p.reason FROM public.tick_payout(d) p;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.my_tick_payout(UUID) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_tick_payout(UUID) TO authenticated;

-- Ticking deadlines: same as in 20261222100000_quest_first_days.sql, paying what tick_payout() says
CREATE OR REPLACE FUNCTION public.deadlines_award_coins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    today DATE := public.edmonton_day(now());
    payout RECORD;
    streak INT;
    milestone INT;
BEGIN
    -- Unticked: the coins for the tick go back (a quest it helped finish stays claimed)
    IF OLD.done AND NOT NEW.done THEN
        DELETE FROM public.coin_ledger WHERE user_id = NEW.user_id AND reason = 'deadline' AND ref = NEW.id::text;
        RETURN NEW;
    END IF;
    IF NOT (NEW.done AND NOT OLD.done) THEN
        RETURN NEW;
    END IF;
    SELECT * INTO payout FROM public.tick_payout(NEW);
    IF payout.reason <> 'paid' THEN
        RETURN NEW;
    END IF;
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
    VALUES (NEW.user_id, payout.amount, 'deadline', NEW.id::text)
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

-- ---------------------------------------------------------------------------------------------------
-- 4. Badges: same as in 20261216130000_coins_quests_badges.sql, except the deadline ones count like coins
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.badge_progress(p_user UUID)
RETURNS TABLE (badge TEXT, goal INT, progress INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    -- Ticks that could pay: school, on time, on the calendar before the day they were due and ticked (or in the
    -- person's first days). Counted at most 20 a week, like paid ticks.
    WITH real_ticks AS (
        SELECT d.*,
               date_trunc('week', public.edmonton_day(coalesce(d.done_at, d.created_at)))::date AS week
        FROM public.deadlines d
        WHERE d.user_id = p_user AND NOT d.personal
          AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time)
          AND public.counts_for_rewards(p_user, d.created_at, d.done_at, d.date)
    ), on_time AS (
        SELECT coalesce(sum(least(n, 20)), 0) AS n FROM (SELECT count(*) AS n FROM real_ticks GROUP BY week) w
    ), early AS (
        SELECT coalesce(sum(least(n, 20)), 0) AS n FROM (
            SELECT count(*) AS n FROM real_ticks t
            WHERE t.done_at IS NOT NULL AND public.edmonton_day(t.done_at) <= t.date - 3
            GROUP BY t.week
        ) w
    ), counts AS (
        SELECT
            (SELECT count(*) FROM public.deadlines d WHERE d.user_id = p_user AND NOT d.personal) AS school,
            (SELECT n FROM on_time) AS on_time,
            (SELECT s.streak FROM public.streaks_for(ARRAY[p_user]) s) AS streak,
            (SELECT n FROM early) AS early,
            -- Exams that were on the calendar a week before their date
            (SELECT count(*) FROM public.deadlines d
             WHERE d.user_id = p_user AND d.done AND d.category IN ('midterm', 'final')
               AND public.edmonton_day(d.created_at) <= d.date - 7) AS exams,
            (SELECT count(*) FROM public.coin_ledger c WHERE c.user_id = p_user AND c.reason = 'planner') AS planned,
            (SELECT count(*) FROM public.coin_ledger c WHERE c.user_id = p_user AND c.reason = 'quest') AS quests,
            -- Different people I've had a real chat with: both of us sent something in a pair chat
            (SELECT count(DISTINCT CASE WHEN m.user_a = p_user THEN m.user_b ELSE m.user_a END)
             FROM public.study_matches m
             JOIN public.conversations c ON c.match_id = m.id
             WHERE p_user IN (m.user_a, m.user_b)
               AND EXISTS (SELECT 1 FROM public.study_messages x WHERE x.conversation_id = c.id AND x.sender = m.user_a)
               AND EXISTS (SELECT 1 FROM public.study_messages x WHERE x.conversation_id = c.id AND x.sender = m.user_b)
            ) AS classmates,
            (SELECT count(*) FROM public.study_sessions s
             WHERE s.created_by = p_user AND s.cancelled_at IS NULL
               AND (SELECT count(*) FROM public.study_session_rsvps r WHERE r.session_id = s.id AND r.going) >= 2
            ) AS hosted,
            (SELECT count(*) FROM public.stickers s WHERE s.owner = p_user) AS stickers,
            (SELECT count(*) FROM public.sticker_saves v JOIN public.stickers s ON s.id = v.sticker_id
             WHERE s.owner = p_user AND v.user_id <> p_user) AS saved_by_others,
            (SELECT count(*) FROM public.owned_items o WHERE o.user_id = p_user) AS owned
    )
    SELECT b.badge, b.goal, least(b.progress, b.goal)::int
    FROM counts c
    CROSS JOIN LATERAL (VALUES
        ('first-course', 1, c.school),
        ('on-time-10', 10, c.on_time),
        ('on-time-50', 50, c.on_time),
        ('on-time-100', 100, c.on_time),
        ('streak-10', 10, c.streak),
        ('streak-25', 25, c.streak),
        ('early-10', 10, c.early),
        ('exams-5', 5, c.exams),
        ('planner-7', 7, c.planned),
        ('quests-10', 10, c.quests),
        ('classmates-3', 3, c.classmates),
        ('classmates-10', 10, c.classmates),
        ('host-3', 3, c.hosted),
        ('sticker-5', 5, c.stickers),
        ('trendsetter', 5, c.saved_by_others),
        ('collector', 5, c.owned)
    ) AS b (badge, goal, progress);
$$;

REVOKE EXECUTE ON FUNCTION public.badge_progress(UUID) FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 5. Quest progress: same as in 20261222100000_quest_first_days.sql, except the exam quest's exam has to have
-- been on the calendar 3 days before it was planned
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
            SELECT count(*) FROM public.planner_activity a
            JOIN public.deadlines d ON d.id = a.deadline_id
            WHERE a.user_id = p_user AND a.kind = 'planned' AND d.category IN ('midterm', 'final')
              AND a.day BETWEEN p_week AND p_week + 6
              AND public.edmonton_day(d.created_at) <= a.day - 3)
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
