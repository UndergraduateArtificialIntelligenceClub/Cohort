-- "Due today": a morning list of what's due today, with its own switch.
-- Run after 20261203160000_ready_poll.sql, and BEFORE deploying the frontend that goes with it (the
-- Notifications settings read and save the new column). Safe to run twice.
-- After running it, redeploy the send-notifications Edge Function, which writes the new notification's text.
--
-- Until now the last reminder for a deadline came the day before. For something due at 11:59 PM that's more
-- than a day ahead, and the day itself is when people actually do it. So:
--   Due today    At 9am (Edmonton time), one notification listing everything still to do today, personal
--                dates included. Things already ticked done are left out, and so is anything whose time has
--                already passed (an 8:30am quiz). Nothing due today: nothing sent.
--   Its own switch   notification_settings.due_today, on unless someone turns it off. It's separate from
--                "Deadline reminders" so a person can keep the day-before reminders and drop this one, or
--                the other way round.
--   Sundays      The 10am week summary already starts with what's due today, so people who get that
--                (Deadline reminders on) don't also get this an hour earlier.
-- Only sent between 9am and noon, so a late run never turns it into an afternoon notification.

ALTER TABLE public.notification_settings ADD COLUMN IF NOT EXISTS due_today BOOLEAN NOT NULL DEFAULT TRUE;

-- Remembered next to the other per-deadline reminders, so each one is sent once
ALTER TABLE public.deadline_reminders_sent DROP CONSTRAINT IF EXISTS deadline_reminders_sent_kind_check;
ALTER TABLE public.deadline_reminders_sent ADD CONSTRAINT deadline_reminders_sent_kind_check
    CHECK (kind IN ('day_before', 'heads_up', 'cooked', 'due_today'));

CREATE OR REPLACE FUNCTION public.pending_due_today(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (
    user_id UUID, deadline_id UUID, course TEXT, title TEXT, due DATE, due_time TIME,
    category TEXT, weight DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH clock AS (
        SELECT (p_now AT TIME ZONE 'America/Edmonton')::date AS today,
               (p_now AT TIME ZONE 'America/Edmonton')::time AS now_time,
               extract(DOW FROM p_now AT TIME ZONE 'America/Edmonton')::int AS dow
    )
    SELECT d.user_id, d.id, d.course, d.title, d.date, d.time, d.category, d.weight
    FROM public.deadlines d
    CROSS JOIN clock c
    CROSS JOIN LATERAL (
        SELECT coalesce((SELECT s.due_today FROM public.notification_settings s WHERE s.user_id = d.user_id), TRUE) AS due_today,
               coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = d.user_id), TRUE) AS deadlines
    ) wants
    WHERE c.now_time >= TIME '09:00' AND c.now_time < TIME '12:00'
      AND d.date = c.today
      AND NOT d.done
      -- Already started or already due: too late to be useful
      AND (d.time IS NULL OR d.time > c.now_time)
      AND wants.due_today
      -- Sunday's week summary covers today for the people who get it
      AND NOT (c.dow = 0 AND wants.deadlines)
      AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
      AND NOT EXISTS (
          SELECT 1 FROM public.deadline_reminders_sent r
          WHERE r.deadline_id = d.id AND r.kind = 'due_today' AND r.due_date = d.date
      );
$$;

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
        OR EXISTS (SELECT 1 FROM public.pending_wrapped(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_due_today(p_now));
$$;

-- What the Edge Function should send right now, marked as sent in the same step so nothing goes out twice.
-- One row per notification. Same as in 20261203150000_more_notifications.sql, plus 'today':
--   'study_buddy'  data = { match_id, course, partner_name, new_match }
--   'deadlines'    data = { tomorrow: [deadline...], heads_up: [deadline...] }, one row per person
--   'week'         data = see pending_week_summaries
--   'cooked'       data = { exams: [{ course, title, category }...] }, one row per person
--   'wrapped'      data = { term, label, survived }
--   'today'        data = { today: [deadline...] }, one row per person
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
    ), due_today AS (
        SELECT * FROM public.pending_due_today(p_now)
    ), mark_chats AS (
        INSERT INTO public.study_buddy_alerts (match_id, user_id, alerted_at)
        SELECT c.match_id, c.user_id, p_now FROM due_chats c
        ON CONFLICT ON CONSTRAINT study_buddy_alerts_pkey DO UPDATE SET alerted_at = EXCLUDED.alerted_at
    ), mark_reminders AS (
        INSERT INTO public.deadline_reminders_sent (deadline_id, kind, due_date, sent_at)
        SELECT r.deadline_id, r.kind, r.due, p_now FROM due_reminders r
        UNION ALL
        SELECT k.deadline_id, 'cooked', k.due, p_now FROM due_cooked k
        UNION ALL
        SELECT t.deadline_id, 'due_today', t.due, p_now FROM due_today t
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
        UNION ALL
        SELECT t.user_id, 'today'::text,
               jsonb_build_object('today', jsonb_agg(
                   jsonb_build_object('course', t.course, 'title', t.title, 'date', t.due, 'time', t.due_time,
                                      'category', t.category, 'weight', t.weight)
                   ORDER BY t.due_time NULLS LAST, t.course, t.title))
        FROM due_today t
        GROUP BY t.user_id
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
REVOKE EXECUTE ON FUNCTION public.pending_due_today(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notifications_waiting(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) TO service_role;
