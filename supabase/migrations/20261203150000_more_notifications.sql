-- More useful notifications: reminders at the right time, a Sunday "your week" summary with a hell week
-- warning, a nudge to answer "How cooked are you?", and "your term wrapped is ready".
-- Run after 20261203140000_cooked_poll.sql. Safe to run twice.
-- After running it, redeploy the send-notifications Edge Function, which writes the new notifications' text.
-- Until then the new kinds would go out with the wrong words, so do both together.
--
-- What changes (all times are Edmonton time, and nothing is ever sent from 11pm to 8am):
--   Evening before   A deadline with a time is now reminded exactly 24 hours before (due 2:00 PM Thursday:
--                    reminded 2:00 PM Wednesday). With no time, or a time in quiet hours (11:59 PM), it's
--                    still 7pm the evening before. The 3-day heads-up stays at 7pm.
--   Your week        Sunday at 10am: how many things are left this week (Sunday to Saturday, the same row as
--                    the calendar grid), what's due today, and the biggest thing coming. Skipped when the week
--                    is empty. Covered by the "Deadline reminders" switch, like everything here.
--   Hell week        Not its own notification. The Sunday summary says so one week ahead ("next week is your
--                    heaviest") and again on the Sunday it starts. hell_week_for() decides, with the same rule
--                    as the calendar's label: makeForecast() in frontend/src/lib/planner.ts, counting only
--                    what's still to do. KEEP THE TWO THE SAME (weights, 8 weeks, 2x the usual week, 25).
--   How cooked       The evening of a midterm or final (5pm, or 3 hours after it starts if that's later):
--                    one nudge to answer the poll. Quizzes only get the card in the app, or it would be weekly.
--   Term wrapped     Once a term, the morning after your last deadline: "your wrapped is ready".
--                    The term rule is term_of(), the same as termOf() in frontend/src/lib/wrapped.ts.

-- ---------------------------------------------------------------------------------------------------
-- Remembering what was sent
-- ---------------------------------------------------------------------------------------------------

-- Once-per-person notifications that aren't about one deadline: the week summary (key = that Sunday) and
-- term wrapped (key = the term, e.g. "2026-fall").
CREATE TABLE IF NOT EXISTS public.notices_sent (
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('week', 'wrapped')),
    key TEXT NOT NULL CHECK (char_length(key) BETWEEN 1 AND 40),
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind, key)
);

-- For the sender only, like deadline_reminders_sent
ALTER TABLE public.notices_sent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notices_sent FROM anon, authenticated;

-- The poll nudge is about one deadline, so it's remembered next to the reminders
ALTER TABLE public.deadline_reminders_sent DROP CONSTRAINT IF EXISTS deadline_reminders_sent_kind_check;
ALTER TABLE public.deadline_reminders_sent ADD CONSTRAINT deadline_reminders_sent_kind_check
    CHECK (kind IN ('day_before', 'heads_up', 'cooked'));

-- ---------------------------------------------------------------------------------------------------
-- Reminders: 24 hours before when there's a time
-- ---------------------------------------------------------------------------------------------------

-- Same columns as in 20261124120000_due_times.sql; only when each one becomes due has changed.
-- A reminder that's due stays due until 11pm that evening, so one that was missed (the phone was subscribed
-- late, a run failed) still goes out the same day, and never overnight.
CREATE OR REPLACE FUNCTION public.pending_deadline_reminders(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (
    user_id UUID, deadline_id UUID, kind TEXT, course TEXT, title TEXT, due DATE, due_time TIME,
    category TEXT, weight DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH clock AS (
        SELECT (p_now AT TIME ZONE 'America/Edmonton')::date AS today,
               (p_now AT TIME ZONE 'America/Edmonton')::time AS now_time
    )
    SELECT d.user_id, d.id, k.kind, d.course, d.title, d.date, d.time, d.category, d.weight
    FROM public.deadlines d
    CROSS JOIN clock c
    CROSS JOIN (VALUES ('day_before', 1), ('heads_up', 3)) AS k (kind, days_ahead)
    WHERE NOT public.in_quiet_hours(p_now)
      AND d.date = c.today + k.days_ahead
      AND c.now_time >= CASE
              -- 24 hours before, when that isn't in quiet hours
              WHEN k.kind = 'day_before' AND d.time >= TIME '08:00' AND d.time < TIME '23:00' THEN d.time
              ELSE TIME '19:00'
          END
      AND NOT d.done
      -- Heads-ups are only for school exams and anything worth 15% or more. Personal items only get the evening before.
      AND (k.kind = 'day_before' OR (NOT d.personal AND (d.category IN ('midterm', 'final') OR d.weight >= 15)))
      AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
      AND coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = d.user_id), TRUE)
      AND NOT EXISTS (
          SELECT 1 FROM public.deadline_reminders_sent r
          WHERE r.deadline_id = d.id AND r.kind = k.kind AND r.due_date = d.date
      );
$$;

-- ---------------------------------------------------------------------------------------------------
-- Hell week, worked out in the database
-- ---------------------------------------------------------------------------------------------------

-- How heavy one deadline is when comparing weeks: its weight, or a guess from its kind when the syllabus gave
-- none. Same numbers as GUESSED_WEIGHT in frontend/src/lib/planner.ts.
CREATE OR REPLACE FUNCTION public.deadline_load(p_category TEXT, p_weight DOUBLE PRECISION)
RETURNS DOUBLE PRECISION
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
    SELECT coalesce(p_weight, CASE p_category
        WHEN 'final' THEN 30
        WHEN 'midterm' THEN 20
        WHEN 'assignment' THEN 8
        WHEN 'other' THEN 5
        WHEN 'quiz' THEN 4
        WHEN 'lab' THEN 3
        ELSE 0
    END)::double precision;
$$;

-- One person's hell week, or no row when they don't have one. The same answer as
-- makeForecast(deadlines, today, { openOnly: true }).hell in frontend/src/lib/planner.ts:
--   - weeks run Sunday to Saturday, and only schoolwork counts
--   - the "usual week" is the median of every week of theirs that has something due, done or not
--   - of this week and the 7 after it, take the heaviest by what's still to do (not done, today or later);
--     the earliest wins a tie
--   - it's a hell week only if that is at least twice the usual week, and at least 25
-- start_course and start_title name the biggest thing still to do that week ("start this early").
CREATE OR REPLACE FUNCTION public.hell_week_for(p_user UUID, p_today DATE)
RETURNS TABLE (week_start DATE, due INT, courses INT, start_course TEXT, start_title TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH school AS (
        SELECT d.course, d.title, d.date, d.time, d.done,
               public.deadline_load(d.category, d.weight) AS load,
               d.date - extract(DOW FROM d.date)::int AS wk
        FROM public.deadlines d
        WHERE d.user_id = p_user AND NOT d.personal
    ), usual AS (
        SELECT coalesce(percentile_cont(0.5) WITHIN GROUP (ORDER BY w.load), 0) AS median
        FROM (SELECT sum(s.load) AS load FROM school s GROUP BY s.wk) w
    ), ahead AS (
        SELECT s.wk, sum(s.load) AS load, count(*)::int AS due, count(DISTINCT s.course)::int AS courses
        FROM school s
        WHERE NOT s.done
          AND s.date >= p_today
          AND s.wk < p_today - extract(DOW FROM p_today)::int + 7 * 8
        GROUP BY s.wk
    ), busiest AS (
        SELECT a.wk, a.load, a.due, a.courses FROM ahead a ORDER BY a.load DESC, a.wk LIMIT 1
    )
    SELECT b.wk, b.due, b.courses, biggest.course, biggest.title
    FROM busiest b
    CROSS JOIN usual u
    LEFT JOIN LATERAL (
        SELECT s.course, s.title
        FROM school s
        WHERE s.wk = b.wk AND NOT s.done AND s.date >= p_today
        ORDER BY s.load DESC, s.date, s.time NULLS LAST, s.title
        LIMIT 1
    ) biggest ON TRUE
    WHERE b.load > 0 AND b.load >= greatest(25, 2 * u.median);
$$;

-- ---------------------------------------------------------------------------------------------------
-- Your week: Sunday at 10am
-- ---------------------------------------------------------------------------------------------------

-- One row per person who should get this Sunday's summary. data is:
--   { due,                 how many things are still to do, today (Sunday) to Saturday, personal ones included
--     today: [deadline],   what's due today, earliest first
--     biggest: deadline,   the heaviest exam or 15%+ item later this week, or null
--     next: deadline,      the first thing due after today, or null
--     hell: { when: 'this' | 'next', due, courses, start_course, start_title } or null }
-- where a deadline is { course, title, date, time, category, weight }, as in the reminders.
-- Only sent between 10am and 2pm, so a late run never turns it into a Sunday evening notification that lands
-- on top of the 7pm reminder. Nothing due this week and no hell week next week: no summary.
CREATE OR REPLACE FUNCTION public.pending_week_summaries(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, week_start DATE, data JSONB)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH clock AS (
        SELECT (p_now AT TIME ZONE 'America/Edmonton')::date AS today,
               extract(DOW FROM p_now AT TIME ZONE 'America/Edmonton')::int AS dow,
               extract(HOUR FROM p_now AT TIME ZONE 'America/Edmonton')::int AS hour
    ), people AS (
        SELECT DISTINCT p.user_id, c.today
        FROM public.push_subscriptions p
        CROSS JOIN clock c
        WHERE c.dow = 0
          AND c.hour BETWEEN 10 AND 13
          AND coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = p.user_id), TRUE)
          AND NOT EXISTS (
              SELECT 1 FROM public.notices_sent n
              WHERE n.user_id = p.user_id AND n.kind = 'week' AND n.key = c.today::text
          )
    ), week AS (
        -- Everything still to do this week, as the JSON the notification needs
        SELECT pe.user_id, pe.today, d.date, d.time, d.personal, d.category, d.weight, d.course, d.title,
               jsonb_build_object('course', d.course, 'title', d.title, 'date', d.date, 'time', d.time,
                                  'category', d.category, 'weight', d.weight) AS item
        FROM people pe
        JOIN public.deadlines d
          ON d.user_id = pe.user_id AND NOT d.done AND d.date BETWEEN pe.today AND pe.today + 6
    ), summary AS (
        SELECT pe.user_id, pe.today,
               (SELECT count(*)::int FROM week w WHERE w.user_id = pe.user_id) AS due,
               (SELECT coalesce(jsonb_agg(w.item ORDER BY w.time NULLS LAST, w.course, w.title), '[]'::jsonb)
                FROM week w WHERE w.user_id = pe.user_id AND w.date = pe.today) AS today_items,
               -- The same idea as the 3-day heads-up: only exams and anything worth 15% or more are "big"
               (SELECT w.item FROM week w
                WHERE w.user_id = pe.user_id AND w.date > pe.today AND NOT w.personal
                  AND (w.category IN ('midterm', 'final') OR w.weight >= 15)
                ORDER BY public.deadline_load(w.category, w.weight) DESC, w.date, w.time NULLS LAST, w.title
                LIMIT 1) AS biggest,
               (SELECT w.item FROM week w
                WHERE w.user_id = pe.user_id AND w.date > pe.today
                ORDER BY w.date, w.time NULLS LAST, w.course, w.title
                LIMIT 1) AS next_item,
               (SELECT jsonb_build_object(
                           'when', CASE WHEN h.week_start = pe.today THEN 'this' ELSE 'next' END,
                           'due', h.due, 'courses', h.courses,
                           'start_course', h.start_course, 'start_title', h.start_title)
                FROM public.hell_week_for(pe.user_id, pe.today) h
                -- Further out than next week: it gets its warning on a later Sunday
                WHERE h.week_start IN (pe.today, pe.today + 7)) AS hell
        FROM people pe
    )
    SELECT s.user_id, s.today,
           jsonb_build_object('due', s.due, 'today', s.today_items, 'biggest', s.biggest,
                              'next', s.next_item, 'hell', s.hell)
    FROM summary s
    WHERE s.due > 0 OR s.hell->>'when' = 'next';
$$;

-- ---------------------------------------------------------------------------------------------------
-- "How cooked are you?" nudge
-- ---------------------------------------------------------------------------------------------------

-- Midterms and finals that are over and not answered yet. Asked from 5pm on the exam's day, or 3 hours after
-- it starts if that's later (a 6pm final is asked about at 9pm), until noon the next day. Quiet hours hold an
-- evening exam's nudge until 8am. Same "when" as cookedOpensAt() in frontend/src/lib/cooked.ts.
CREATE OR REPLACE FUNCTION public.pending_cooked_asks(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, deadline_id UUID, course TEXT, title TEXT, due DATE, category TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT d.user_id, d.id, d.course, d.title, d.date, d.category
    FROM public.deadlines d
    CROSS JOIN (SELECT (p_now AT TIME ZONE 'America/Edmonton') AS local) c
    WHERE NOT public.in_quiet_hours(p_now)
      AND NOT d.personal
      AND d.category IN ('midterm', 'final')
      AND d.date BETWEEN c.local::date - 1 AND c.local::date
      AND c.local >= greatest(d.date + TIME '17:00', d.date + coalesce(d.time, TIME '14:00') + INTERVAL '3 hours')
      AND c.local < d.date + 1 + TIME '12:00'
      AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
      AND coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = d.user_id), TRUE)
      AND NOT EXISTS (
          SELECT 1 FROM public.cooked_votes v
          WHERE v.user_id = d.user_id AND v.course = public.normalize_course(d.course)
            AND v.category = d.category AND v.exam_date = d.date
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.deadline_reminders_sent r
          WHERE r.deadline_id = d.id AND r.kind = 'cooked' AND r.due_date = d.date
      );
$$;

-- ---------------------------------------------------------------------------------------------------
-- Term wrapped
-- ---------------------------------------------------------------------------------------------------

-- The term a date is in. Winter is January to April, Spring/Summer May to August, Fall September to December.
-- Same as termOf() in frontend/src/lib/wrapped.ts.
CREATE OR REPLACE FUNCTION public.term_of(p_date DATE)
RETURNS TABLE (key TEXT, label TEXT, first_day DATE, last_day DATE)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT d.y::text || '-' || t.slug,
           t.name || ' ' || d.y::text,
           make_date(d.y, t.first_month, 1),
           (make_date(d.y, t.last_month, 1) + INTERVAL '1 month' - INTERVAL '1 day')::date
    FROM (SELECT extract(YEAR FROM p_date)::int AS y, extract(MONTH FROM p_date)::int AS m) d
    JOIN (VALUES ('winter', 'Winter', 1, 4), ('summer', 'Spring/Summer', 5, 8), ('fall', 'Fall', 9, 12))
         AS t (slug, name, first_month, last_month)
      ON d.m BETWEEN t.first_month AND t.last_month;
$$;

-- People whose term is over and who haven't been told their wrapped is ready. Same rule as wrappedTerm() in
-- frontend/src/lib/wrapped.ts, so the notification never points at a page that isn't open:
--   - the term is the one a week ago was in (so someone whose last final is April 30 still gets it on May 1)
--   - it's the 8th of the term's last month or later (nobody's term is over in October)
--   - they have 5 or more school deadlines in the term, and the last one has passed
-- Sent between 10am and 2pm.
CREATE OR REPLACE FUNCTION public.pending_wrapped(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, term_key TEXT, label TEXT, survived INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH clock AS (
        SELECT (p_now AT TIME ZONE 'America/Edmonton')::date AS today,
               extract(HOUR FROM p_now AT TIME ZONE 'America/Edmonton')::int AS hour
    ), term AS (
        SELECT c.today, t.key, t.label, t.first_day, t.last_day
        FROM clock c
        CROSS JOIN LATERAL public.term_of(c.today - 7) t
        WHERE c.hour BETWEEN 10 AND 13
          AND c.today >= make_date(extract(YEAR FROM t.last_day)::int, extract(MONTH FROM t.last_day)::int, 8)
    )
    SELECT d.user_id, term.key, term.label, count(*)::int
    FROM public.deadlines d
    JOIN term ON d.date BETWEEN term.first_day AND term.last_day
    WHERE NOT d.personal
      AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
      AND coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = d.user_id), TRUE)
      AND NOT EXISTS (
          SELECT 1 FROM public.notices_sent n
          WHERE n.user_id = d.user_id AND n.kind = 'wrapped' AND n.key = term.key
      )
    GROUP BY d.user_id, term.key, term.label, term.today
    HAVING count(*) >= 5 AND max(d.date) < term.today;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------------------------------------

-- Cheap check for the cron job, so the Edge Function only runs when there's something to send
CREATE OR REPLACE FUNCTION public.notifications_waiting(p_now TIMESTAMPTZ DEFAULT now())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.pending_study_buddy_alerts(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_deadline_reminders(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_week_summaries(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_cooked_asks(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_wrapped(p_now));
$$;

-- What the Edge Function should send right now, marked as sent in the same step so nothing goes out twice.
-- One row per notification. The kinds from 20261124120000_due_times.sql are unchanged:
--   'study_buddy'  data = { match_id, course, partner_name, new_match }
--   'deadlines'    data = { tomorrow: [deadline...], heads_up: [deadline...] }, one row per person
-- and three are new:
--   'week'         data = see pending_week_summaries
--   'cooked'       data = { exams: [{ course, title, category }...] }, one row per person
--   'wrapped'      data = { term, label, survived }
CREATE OR REPLACE FUNCTION public.claim_due_notifications(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, kind TEXT, data JSONB, badge INT, subscriptions JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    -- Two runs at once (a slow one and the next minute's) would otherwise both send the same things
    PERFORM pg_advisory_xact_lock(hashtext('cohort:claim_due_notifications'));

    -- The INSERTs run even though nothing below reads them, so everything returned is marked as sent
    RETURN QUERY
    WITH due_chats AS (
        SELECT * FROM public.pending_study_buddy_alerts(p_now)
    ), due_reminders AS (
        SELECT * FROM public.pending_deadline_reminders(p_now)
    ), due_weeks AS (
        SELECT * FROM public.pending_week_summaries(p_now)
    ), due_cooked AS (
        SELECT * FROM public.pending_cooked_asks(p_now)
    ), due_wrapped AS (
        SELECT * FROM public.pending_wrapped(p_now)
    ), mark_chats AS (
        INSERT INTO public.study_buddy_alerts (match_id, user_id, alerted_at)
        SELECT c.match_id, c.user_id, p_now FROM due_chats c
        ON CONFLICT ON CONSTRAINT study_buddy_alerts_pkey DO UPDATE SET alerted_at = EXCLUDED.alerted_at
    ), mark_reminders AS (
        INSERT INTO public.deadline_reminders_sent (deadline_id, kind, due_date, sent_at)
        SELECT r.deadline_id, r.kind, r.due, p_now FROM due_reminders r
        UNION ALL
        SELECT k.deadline_id, 'cooked', k.due, p_now FROM due_cooked k
        ON CONFLICT DO NOTHING
    ), mark_notices AS (
        INSERT INTO public.notices_sent (user_id, kind, key, sent_at)
        SELECT w.user_id, 'week', w.week_start::text, p_now FROM due_weeks w
        UNION ALL
        SELECT x.user_id, 'wrapped', x.term_key, p_now FROM due_wrapped x
        ON CONFLICT DO NOTHING
    ), items AS (
        SELECT c.user_id, 'study_buddy'::text AS kind,
               jsonb_build_object(
                   'match_id', c.match_id, 'course', c.course,
                   'partner_name', c.partner_name, 'new_match', c.new_match
               ) AS data
        FROM due_chats c
        UNION ALL
        SELECT r.user_id, 'deadlines'::text,
               jsonb_build_object(
                   'tomorrow', coalesce(jsonb_agg(
                       jsonb_build_object('course', r.course, 'title', r.title, 'date', r.due, 'time', r.due_time,
                                          'category', r.category, 'weight', r.weight)
                       ORDER BY r.due_time NULLS LAST, r.course, r.title) FILTER (WHERE r.kind = 'day_before'), '[]'::jsonb),
                   'heads_up', coalesce(jsonb_agg(
                       jsonb_build_object('course', r.course, 'title', r.title, 'date', r.due, 'time', r.due_time,
                                          'category', r.category, 'weight', r.weight)
                       ORDER BY r.due_time NULLS LAST, r.course, r.title) FILTER (WHERE r.kind = 'heads_up'), '[]'::jsonb)
               )
        FROM due_reminders r
        GROUP BY r.user_id
        UNION ALL
        SELECT w.user_id, 'week'::text, w.data
        FROM due_weeks w
        UNION ALL
        SELECT k.user_id, 'cooked'::text,
               jsonb_build_object('exams', jsonb_agg(
                   jsonb_build_object('course', k.course, 'title', k.title, 'category', k.category)
                   ORDER BY k.due, k.course, k.title))
        FROM due_cooked k
        GROUP BY k.user_id
        UNION ALL
        SELECT x.user_id, 'wrapped'::text,
               jsonb_build_object('term', x.term_key, 'label', x.label, 'survived', x.survived)
        FROM due_wrapped x
    )
    SELECT i.user_id, i.kind, i.data,
           public.study_buddy_unread_for(i.user_id),
           (SELECT coalesce(jsonb_agg(jsonb_build_object(
                       'endpoint', p.endpoint,
                       'keys', jsonb_build_object('p256dh', p.p256dh, 'auth', p.auth))), '[]'::jsonb)
            FROM public.push_subscriptions p WHERE p.user_id = i.user_id)
    FROM items i;
END;
$$;

-- Only the sender may run these (the Edge Function connects as service_role)
REVOKE EXECUTE ON FUNCTION public.pending_deadline_reminders(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.deadline_load(TEXT, DOUBLE PRECISION) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.hell_week_for(UUID, DATE) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pending_week_summaries(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pending_cooked_asks(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.term_of(DATE) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pending_wrapped(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notifications_waiting(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) TO service_role;
