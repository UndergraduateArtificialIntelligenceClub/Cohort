-- Push "Add as friend" requests (20261214110000_befriend_study_buddy.sql), so the other person hears about one
-- without opening the chat. Run after 20261214120000_one_chat_per_person.sql. Safe to run twice.
--
-- Deploy the send-notifications Edge Function first: an older copy doesn't know conversation_kind
-- "friend_request" and would word the push as a chat message.
--
-- It's one of the study buddy alerts, with the same switch (notification_settings.study_buddy) and quiet hours.
-- One push per person per chat, ever: study_friend_request_alerts outlives the request, so asking, cancelling and
-- asking again doesn't push again. The push says who asked and the chat's course, like every pair push.
--
-- notifications_waiting() and claim_due_notifications() are copies of the newest ones, in
-- 20261206140000_study_conversation_notifications_metrics.sql, with the friend request added. These are now the
-- newest copies: change these, not that file's.

BEGIN;

SELECT pg_advisory_xact_lock(hashtext('cohort:claim_due_notifications'));

-- Requests already pushed, kept after the request is cancelled or answered
CREATE TABLE IF NOT EXISTS public.study_friend_request_alerts (
    match_id BIGINT NOT NULL REFERENCES public.study_matches (id) ON DELETE CASCADE,
    from_user UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    alerted_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (match_id, from_user)
);

ALTER TABLE public.study_friend_request_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.study_friend_request_alerts FROM PUBLIC, anon, authenticated;

-- Requests in an active course chat whose other person has notifications on and hasn't been pushed about it
CREATE OR REPLACE FUNCTION public.pending_friend_request_alerts(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (
    user_id UUID, match_id BIGINT, from_user UUID, conversation_id BIGINT, course TEXT, asker_name TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH recipients AS (
        SELECT DISTINCT p.user_id
        FROM public.push_subscriptions p
        LEFT JOIN public.notification_settings s ON s.user_id = p.user_id
        WHERE NOT public.in_quiet_hours(p_now) AND coalesce(s.study_buddy, TRUE)
    )
    SELECT r.user_id, f.match_id, f.from_user, c.id, m.course,
           CASE WHEN m.user_a = f.from_user THEN m.user_a_name ELSE m.user_b_name END
    FROM public.study_friend_requests f
    JOIN public.study_matches m ON m.id = f.match_id
    JOIN public.conversations c ON c.match_id = m.id
    JOIN recipients r ON r.user_id = CASE WHEN m.user_a = f.from_user THEN m.user_b ELSE m.user_a END
    WHERE m.ended_at IS NULL
      AND m.course IS NOT NULL
      AND f.from_user IN (m.user_a, m.user_b)
      AND NOT EXISTS (
          SELECT 1 FROM public.study_friend_request_alerts a
          WHERE a.match_id = f.match_id AND a.from_user = f.from_user
      );
$$;

REVOKE EXECUTE ON FUNCTION public.pending_friend_request_alerts(TIMESTAMPTZ) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notifications_waiting(p_now TIMESTAMPTZ DEFAULT now())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.pending_study_buddy_alerts(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_study_group_invite_alerts(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_friend_request_alerts(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_deadline_reminders(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_week_summaries(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_cooked_asks(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_wrapped(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_due_today(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_new_term(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_date_changes(p_now));
$$;

CREATE OR REPLACE FUNCTION public.claim_due_notifications(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, kind TEXT, data JSONB, badge INT, subscriptions JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    -- Two runs at once (a slow one and the next minute's) would otherwise both send the same things
    PERFORM pg_advisory_xact_lock(hashtext('cohort:claim_due_notifications'));

    -- A data-modifying CTE runs even when its output is unused, so every returned item is marked as sent.
    RETURN QUERY
    WITH due_chats AS (
        SELECT * FROM public.pending_study_buddy_alerts(p_now)
    ), due_invites AS (
        SELECT * FROM public.pending_study_group_invite_alerts(p_now)
    ), due_friend_requests AS (
        SELECT * FROM public.pending_friend_request_alerts(p_now)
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
        INSERT INTO public.study_conversation_alerts (
            conversation_id, user_id, member_id, unread_generation, alerted_at
        )
        SELECT c.conversation_id, c.user_id, c.member_id, c.unread_generation, p_now
        FROM due_chats c
        ON CONFLICT ON CONSTRAINT study_conversation_alerts_pkey DO UPDATE
        SET member_id = EXCLUDED.member_id,
            unread_generation = EXCLUDED.unread_generation,
            alerted_at = EXCLUDED.alerted_at
        RETURNING study_conversation_alerts.conversation_id, study_conversation_alerts.user_id
    ), mark_invites AS (
        INSERT INTO public.study_group_invite_alerts (invite_id, user_id, alerted_at)
        SELECT i.invite_id, i.user_id, p_now FROM due_invites i
        ON CONFLICT DO NOTHING
        RETURNING study_group_invite_alerts.invite_id
    ), mark_friend_requests AS (
        INSERT INTO public.study_friend_request_alerts (match_id, from_user, alerted_at)
        SELECT f.match_id, f.from_user, p_now FROM due_friend_requests f
        ON CONFLICT DO NOTHING
        RETURNING study_friend_request_alerts.match_id, study_friend_request_alerts.from_user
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
    ), seen_moves AS (
        -- A notification counts as having been shown the suggestion, exactly like the card on the calendar:
        -- someone who then changes the date by hand is following it, not adding a vote
        UPDATE public.deadline_links l
        SET seen_date = g.to_date
        FROM due_changes g
        WHERE g.kind = 'move' AND l.deadline_id = g.deadline_id AND l.seen_date IS DISTINCT FROM g.to_date
    ), seen_finals AS (
        INSERT INTO public.final_asks AS a (user_id, library_id, seen_date, seen_at)
        SELECT g.user_id, g.library_id, g.to_date, p_now FROM due_changes g WHERE g.kind = 'final'
        ON CONFLICT ON CONSTRAINT final_asks_pkey DO UPDATE
        SET seen_date = EXCLUDED.seen_date,
            seen_at = CASE WHEN a.seen_date IS DISTINCT FROM EXCLUDED.seen_date THEN EXCLUDED.seen_at ELSE a.seen_at END
    ), items AS (
        SELECT c.user_id, 'study_buddy'::text AS kind,
               jsonb_build_object(
                   'conversation_id', c.conversation_id::text,
                   'conversation_kind', c.conversation_kind
               ) || CASE WHEN c.conversation_kind = 'pair' THEN jsonb_build_object(
                   'match_id', c.match_id, 'course', c.course,
                   'partner_name', c.partner_name, 'new_match', c.new_match
               ) ELSE jsonb_build_object('course', c.course) END AS data
        FROM due_chats c
        JOIN mark_chats marked ON marked.conversation_id = c.conversation_id AND marked.user_id = c.user_id
        UNION ALL
        -- Who invited you and the course, never the group's name: owners type that, and it shows on a lock screen
        SELECT i.user_id, 'study_buddy'::text,
               jsonb_build_object(
                   'conversation_kind', 'invite', 'conversation_id', i.conversation_id::text,
                   'invite_id', i.invite_id::text, 'course', i.course, 'inviter_name', i.inviter_name
               )
        FROM due_invites i
        JOIN mark_invites marked ON marked.invite_id = i.invite_id
        UNION ALL
        -- "Add as friend": who asked and the course of the chat, nothing else
        SELECT f.user_id, 'study_buddy'::text,
               jsonb_build_object(
                   'conversation_kind', 'friend_request', 'conversation_id', f.conversation_id::text,
                   'match_id', f.match_id, 'course', f.course, 'partner_name', f.asker_name
               )
        FROM due_friend_requests f
        JOIN mark_friend_requests marked ON marked.match_id = f.match_id AND marked.from_user = f.from_user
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

REVOKE EXECUTE ON FUNCTION public.notifications_waiting(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) TO service_role;

COMMIT;
