-- A notification when classmates changed a date: "CMPUT 174 Assignment 3 may have moved".
-- Run after 20261203190000_date_changes.sql. Safe to run twice.
-- After running it, redeploy the send-notifications Edge Function, which writes the new notification's text.
--
-- The card on the calendar (20261203190000_date_changes.sql) only helps someone who opens Cohort, and the
-- people who most need to hear about an extension or a final's date are the ones who haven't. So:
--   What     One notification when a date suggestion first appears for someone: a date classmates moved, or
--            a final exam date classmates added. It says how many classmates and which days, and to check
--            before changing anything. Tapping it opens the calendar, where the card is. It never moves
--            or adds anything.
--   Once     Each suggestion (this deadline to that day, or this course's final on that day) is sent once
--            per person, even if it goes away and comes back.
--   Together Several at once (a prof shifts every date by a week) arrive as one notification.
--   When     Not in quiet hours. Looked for every 15 minutes, not every minute: it's the one check that
--            reads classmates' calendars, and a date change isn't that urgent.
--   Switch   "Deadline reminders".
-- Which suggestions exist is decided by date_suggestions_for() and final_suggestions_for() alone, so a
-- notification is never sent for something the calendar wouldn't show.

ALTER TABLE public.notices_sent DROP CONSTRAINT IF EXISTS notices_sent_kind_check;
ALTER TABLE public.notices_sent ADD CONSTRAINT notices_sent_kind_check
    CHECK (kind IN ('week', 'wrapped', 'new_term', 'date_change'));

-- kind is 'move' (title and from_date are the deadline's) or 'final' (both null). key names the suggestion
-- for notices_sent; it's a hash because the ids together are longer than a key may be.
CREATE OR REPLACE FUNCTION public.pending_date_changes(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, key TEXT, kind TEXT, course TEXT, title TEXT, from_date DATE, to_date DATE, classmates INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH people AS (
        -- Only people who take part, have notifications on, and want deadline reminders
        SELECT DISTINCT l.user_id
        FROM public.deadline_links l
        WHERE NOT public.in_quiet_hours(p_now)
          AND extract(MINUTE FROM p_now AT TIME ZONE 'America/Edmonton')::int % 15 = 0
          AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = l.user_id)
          AND coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = l.user_id), TRUE)
    ), found AS (
        SELECT p.user_id, md5('move:' || s.deadline_id || ':' || s.to_date) AS key, 'move'::text AS kind,
               public.normalize_course(d.course) AS course, d.title, s.from_date, s.to_date, s.movers AS classmates
        FROM people p
        CROSS JOIN LATERAL public.date_suggestions_for(p.user_id, p_now) s
        JOIN public.deadlines d ON d.id = s.deadline_id
        UNION ALL
        SELECT p.user_id, md5('final:' || f.library_id || ':' || f.to_date), 'final'::text,
               f.course, NULL::text, NULL::date, f.to_date, f.adders
        FROM people p
        CROSS JOIN LATERAL public.final_suggestions_for(p.user_id, p_now) f
    )
    SELECT f.user_id, f.key, f.kind, f.course, f.title, f.from_date, f.to_date, f.classmates
    FROM found f
    WHERE NOT EXISTS (
        SELECT 1 FROM public.notices_sent n
        WHERE n.user_id = f.user_id AND n.kind = 'date_change' AND n.key = f.key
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
        OR EXISTS (SELECT 1 FROM public.pending_new_term(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_date_changes(p_now));
$$;

-- What the Edge Function should send right now, marked as sent in the same step so nothing goes out twice.
-- One row per notification. Same as in 20261203180000_new_term.sql, plus 'date_change':
--   'study_buddy'  data = { match_id, course, partner_name, new_match }
--   'deadlines'    data = { tomorrow: [deadline...], heads_up: [deadline...] }, one row per person
--   'week'         data = see pending_week_summaries
--   'cooked'       data = { exams: [{ course, title, category }...] }, one row per person
--   'wrapped'      data = { term, label, survived }
--   'today'        data = { today: [deadline...] }, one row per person
--   'new_term'     data = { term, label }
--   'date_change'  data = { changes: [{ kind, course, title, from, to, classmates }...] }, one row per person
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
    ), due_changes AS (
        SELECT * FROM public.pending_date_changes(p_now)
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
        UNION ALL
        SELECT g.user_id, 'date_change', g.key, p_now FROM due_changes g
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
        UNION ALL
        SELECT g.user_id, 'date_change'::text,
               jsonb_build_object('changes', jsonb_agg(
                   jsonb_build_object('kind', g.kind, 'course', g.course, 'title', g.title,
                                      'from', g.from_date, 'to', g.to_date, 'classmates', g.classmates)
                   ORDER BY g.to_date, g.course, g.title))
        FROM due_changes g
        GROUP BY g.user_id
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
REVOKE EXECUTE ON FUNCTION public.pending_date_changes(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notifications_waiting(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) TO service_role;
