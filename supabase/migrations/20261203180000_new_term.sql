-- "New term": one notification at the start of Fall and Winter, to people who haven't added that term's courses.
-- Run after 20261203170000_due_today.sql. Safe to run twice.
-- After running it, redeploy the send-notifications Edge Function, which writes the new notification's text.
--
-- A calendar that was full in December is empty in January, and nothing told anyone to come back and fill
-- it. Reminders can't: there's nothing on it to remind about. So once a term:
--   When     The first weekday on or after the 3rd of September or January, between 10am and 2pm (Edmonton
--            time). That's the first week of classes, when syllabi are out. If it couldn't go out that day
--            (the sender was down, or someone turned notifications on a day later), it still can for the
--            next 6 days. Never more than once a term per person.
--   Who      People who used Cohort before the term (a school deadline dated before it starts) and have
--            added nothing for it: no school deadline dated in the term that was added in the 30 days
--            before it started or since. A full-year course uploaded in September has winter dates, but
--            they were added months ago, so its owner is still asked about their new winter courses.
--   Not      Spring/Summer. Most students aren't taking courses then, and telling them to add some is noise.
--   Switch   "Deadline reminders", like term wrapped. No switch of its own for one notification a term.
-- Personal dates don't count either way: they aren't courses.

ALTER TABLE public.notices_sent DROP CONSTRAINT IF EXISTS notices_sent_kind_check;
ALTER TABLE public.notices_sent ADD CONSTRAINT notices_sent_kind_check
    CHECK (kind IN ('week', 'wrapped', 'new_term'));

CREATE OR REPLACE FUNCTION public.pending_new_term(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, term_key TEXT, label TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH clock AS (
        SELECT (p_now AT TIME ZONE 'America/Edmonton')::date AS today,
               extract(HOUR FROM p_now AT TIME ZONE 'America/Edmonton')::int AS hour
    ), term AS (
        SELECT c.today, t.key, t.label, t.first_day, t.last_day,
               -- The 3rd, or the Monday after when the 3rd is on a weekend
               t.first_day + 2 + CASE extract(DOW FROM t.first_day + 2)::int WHEN 6 THEN 2 WHEN 0 THEN 1 ELSE 0 END AS opens
        FROM clock c
        CROSS JOIN LATERAL public.term_of(c.today) t
        WHERE c.hour BETWEEN 10 AND 13
          AND extract(MONTH FROM t.first_day)::int IN (1, 9)
    )
    SELECT s.user_id, term.key, term.label
    FROM (SELECT DISTINCT p.user_id FROM public.push_subscriptions p) s
    CROSS JOIN term
    WHERE term.today BETWEEN term.opens AND term.opens + 6
      AND coalesce((SELECT n.deadlines FROM public.notification_settings n WHERE n.user_id = s.user_id), TRUE)
      -- Was here before this term
      AND EXISTS (
          SELECT 1 FROM public.deadlines d
          WHERE d.user_id = s.user_id AND NOT d.personal AND d.date < term.first_day
      )
      -- Hasn't added anything for it
      AND NOT EXISTS (
          SELECT 1 FROM public.deadlines d
          WHERE d.user_id = s.user_id AND NOT d.personal
            AND d.date BETWEEN term.first_day AND term.last_day
            AND d.created_at >= term.first_day - 30
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.notices_sent n
          WHERE n.user_id = s.user_id AND n.kind = 'new_term' AND n.key = term.key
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
        OR EXISTS (SELECT 1 FROM public.pending_due_today(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_new_term(p_now));
$$;

-- What the Edge Function should send right now, marked as sent in the same step so nothing goes out twice.
-- One row per notification. Same as in 20261203170000_due_today.sql, plus 'new_term':
--   'study_buddy'  data = { match_id, course, partner_name, new_match }
--   'deadlines'    data = { tomorrow: [deadline...], heads_up: [deadline...] }, one row per person
--   'week'         data = see pending_week_summaries
--   'cooked'       data = { exams: [{ course, title, category }...] }, one row per person
--   'wrapped'      data = { term, label, survived }
--   'today'        data = { today: [deadline...] }, one row per person
--   'new_term'     data = { term, label }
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
    ), due_terms AS (
        SELECT * FROM public.pending_new_term(p_now)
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
        UNION ALL
        SELECT n.user_id, 'new_term', n.term_key, p_now FROM due_terms n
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
        UNION ALL
        SELECT n.user_id, 'new_term'::text, jsonb_build_object('term', n.term_key, 'label', n.label)
        FROM due_terms n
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
REVOKE EXECUTE ON FUNCTION public.pending_new_term(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notifications_waiting(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) TO service_role;
