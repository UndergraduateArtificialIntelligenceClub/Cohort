-- Rewards for ticking deadlines done (frontend/src/lib/rewards.ts). Run after 20261206150000. Safe to run twice.
--
--   on_time()            ticked on or before the day it was due. Same rule as onTime() in lib/rewards.ts:
--                        change the two together.
--   classmates_done()    "14 classmates in CMPUT 274 finished it too", after you tick something. A count only,
--                        never who, and 0 under 5 so a small number can't point at anyone (like the exam poll).
--   pending_week_summaries()  the Sunday summary also says how last week went: "Last week: all 6 on time."
--                        (newest copy; the one before is in 20261203150000_more_notifications.sql)

-- ---------------------------------------------------------------------------------------------------
-- On time
-- ---------------------------------------------------------------------------------------------------

-- Ticked on or before its due day, Edmonton time. An exam you sit counts whenever it's ticked ("How cooked are
-- you?" opens 3 hours after it starts, so it's often ticked the next day). One ticked before done_at was
-- recorded (20261203130000_done_at.sql) gets the benefit of the doubt.
CREATE OR REPLACE FUNCTION public.on_time(
    p_done BOOLEAN, p_done_at TIMESTAMPTZ, p_date DATE, p_category TEXT, p_title TEXT, p_time TIME
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT coalesce(p_done, FALSE)
       AND (p_done_at IS NULL
            OR public.is_sat_exam(p_category, p_title, p_time)
            OR (p_done_at AT TIME ZONE 'America/Edmonton')::date <= p_date);
$$;

-- ---------------------------------------------------------------------------------------------------
-- Classmates who finished it too
-- ---------------------------------------------------------------------------------------------------

-- Other people with the same deadline: same course (stored normalized, so plain = works), same day, and the same
-- title once case and spaces are ignored. "Quiz 4" and "Quiz #4" don't match, on purpose: a wrong count is worse
-- than none, the same bar as classmate date changes.
CREATE INDEX IF NOT EXISTS deadlines_course_date_idx ON public.deadlines (course, date);

-- How many classmates have ticked the same deadline done. Only for your own school deadline. 0 when it's
-- fewer than 5, decided here so the app never learns a small number.
CREATE OR REPLACE FUNCTION public.classmates_done(p_deadline UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH mine AS (
        SELECT d.user_id, d.course, d.date, regexp_replace(lower(btrim(d.title)), '\s+', ' ', 'g') AS title
        FROM public.deadlines d
        WHERE d.id = p_deadline AND d.user_id = auth.uid() AND d.course IS NOT NULL
    ), others AS (
        SELECT count(DISTINCT o.user_id)::int AS n
        FROM mine m
        JOIN public.deadlines o
          ON o.course = m.course AND o.date = m.date AND o.user_id <> m.user_id AND o.done
         AND regexp_replace(lower(btrim(o.title)), '\s+', ' ', 'g') = m.title
    )
    SELECT CASE WHEN n >= 5 THEN n ELSE 0 END FROM others;
$$;

REVOKE EXECUTE ON FUNCTION public.classmates_done(UUID) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.classmates_done(UUID) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Your week: Sunday at 10am, now with last week
-- ---------------------------------------------------------------------------------------------------

-- One row per person who should get this Sunday's summary. data is:
--   { due,                 how many things are still to do, today (Sunday) to Saturday, personal ones included
--     today: [deadline],   what's due today, earliest first
--     biggest: deadline,   the heaviest exam or 15%+ item later this week, or null
--     next: deadline,      the first thing due after today, or null
--     hell: { when: 'this' | 'next', due, courses, start_course, start_title } or null
--     last_week: { due, on_time } or null }
-- where a deadline is { course, title, date, time, category, weight }, as in the reminders. last_week counts the
-- school deadlines due last Sunday to Saturday and how many were ticked on time (on_time() above); null when
-- there were none. compose.ts decides whether it's worth saying.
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
                WHERE h.week_start IN (pe.today, pe.today + 7)) AS hell,
               -- Last Sunday to yesterday (Saturday): school deadlines only, like the app's streak
               (SELECT jsonb_build_object(
                           'due', count(*)::int,
                           'on_time', count(*) FILTER (
                               WHERE public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time))::int)
                FROM public.deadlines d
                WHERE d.user_id = pe.user_id AND NOT d.personal
                  AND d.date BETWEEN pe.today - 7 AND pe.today - 1
                HAVING count(*) > 0) AS last_week
        FROM people pe
    )
    SELECT s.user_id, s.today,
           jsonb_build_object('due', s.due, 'today', s.today_items, 'biggest', s.biggest,
                              'next', s.next_item, 'hell', s.hell, 'last_week', s.last_week)
    FROM summary s
    WHERE s.due > 0 OR s.hell->>'when' = 'next';
$$;

-- CREATE OR REPLACE keeps grants; repeated so this file says who can call what
REVOKE EXECUTE ON FUNCTION public.pending_week_summaries(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.on_time(BOOLEAN, TIMESTAMPTZ, DATE, TEXT, TEXT, TIME) FROM public, anon, authenticated;
