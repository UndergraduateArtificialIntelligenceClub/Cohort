-- Notify active recipients once per unread period, with badges matching the Study Buddy inbox.
-- Also push each group invitation once, saying who invited you and to which course's group.
-- Deploy the send-notifications composer with support for both payload versions before running this migration.

BEGIN;

SELECT pg_advisory_xact_lock(hashtext('cohort:claim_due_notifications'));

CREATE TABLE IF NOT EXISTS public.study_conversation_alerts (
    conversation_id BIGINT NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    member_id BIGINT NOT NULL REFERENCES public.conversation_members (id) ON DELETE CASCADE,
    unread_generation BIGINT NOT NULL,
    alerted_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (conversation_id, user_id)
);

ALTER TABLE public.study_conversation_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.study_conversation_alerts FROM PUBLIC, anon, authenticated;

-- Invitations already pushed. One push per invitation, ever: a reminder before it expires would be a second ask.
CREATE TABLE IF NOT EXISTS public.study_group_invite_alerts (
    invite_id BIGINT PRIMARY KEY REFERENCES public.study_group_invites (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    alerted_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS study_group_invite_alerts_user_idx ON public.study_group_invite_alerts (user_id);

ALTER TABLE public.study_group_invite_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.study_group_invite_alerts FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    IF to_regclass('public.study_buddy_alerts') IS NOT NULL THEN
        -- Legacy marks read the entire pair. Keep newer claims in the current generation and
        -- preserve older claims in the previous generation so they cannot suppress a new alert.
        INSERT INTO public.study_conversation_alerts (
            conversation_id, user_id, member_id, unread_generation, alerted_at
        )
        SELECT c.id, a.user_id, m.id,
               CASE WHEN m.read_at IS NULL OR a.alerted_at >= m.read_at
                    THEN m.unread_generation ELSE m.unread_generation - 1 END,
               a.alerted_at
        FROM public.study_buddy_alerts a
        JOIN public.conversations c ON c.match_id = a.match_id
        JOIN public.conversation_members m ON m.conversation_id = c.id AND m.user_id = a.user_id
        ON CONFLICT DO NOTHING;
    END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.notifications_waiting(TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.pending_study_buddy_alerts(TIMESTAMPTZ);

CREATE FUNCTION public.pending_study_buddy_alerts(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (
    user_id UUID, conversation_id BIGINT, conversation_kind TEXT, match_id BIGINT,
    course TEXT, partner_name TEXT, new_match BOOLEAN,
    member_id BIGINT, unread_generation BIGINT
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
    SELECT r.user_id, c.conversation_id, c.kind, c.match_id, c.course,
           CASE WHEN pair.user_a = r.user_id THEN pair.user_b_name ELSE pair.user_a_name END,
           c.kind = 'pair' AND m.read_at IS NULL,
           m.id, m.unread_generation
    FROM recipients r
    CROSS JOIN LATERAL public.study_conversation_unread_activity(r.user_id) c
    JOIN public.conversation_members m
      ON m.conversation_id = c.conversation_id AND m.user_id = r.user_id AND m.left_at IS NULL
    LEFT JOIN public.study_matches pair ON pair.id = c.match_id
    WHERE NOT EXISTS (
        SELECT 1
        FROM public.study_conversation_alerts a
        WHERE a.conversation_id = c.conversation_id
          AND a.user_id = r.user_id
          AND a.member_id = m.id
          AND a.unread_generation = m.unread_generation
    );
$$;

-- Invitations someone can still accept and hasn't been pushed about. Same switch and quiet hours as chats.
CREATE OR REPLACE FUNCTION public.pending_study_group_invite_alerts(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, invite_id BIGINT, conversation_id BIGINT, course TEXT, inviter_name TEXT)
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
    SELECT r.user_id, i.invite_id, i.conversation_id, i.course, i.inviter_name
    FROM recipients r
    CROSS JOIN LATERAL public.open_study_group_invites_for(r.user_id) i
    WHERE i.expires_at > p_now
      AND NOT EXISTS (SELECT 1 FROM public.study_group_invite_alerts a WHERE a.invite_id = i.invite_id);
$$;

CREATE FUNCTION public.notifications_waiting(p_now TIMESTAMPTZ DEFAULT now())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.pending_study_buddy_alerts(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_study_group_invite_alerts(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_deadline_reminders(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_week_summaries(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_cooked_asks(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_wrapped(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_due_today(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_new_term(p_now))
        OR EXISTS (SELECT 1 FROM public.pending_date_changes(p_now));
$$;

REVOKE EXECUTE ON FUNCTION public.pending_study_buddy_alerts(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pending_study_group_invite_alerts(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notifications_waiting(TIMESTAMPTZ) FROM public, anon, authenticated;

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

REVOKE EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) TO service_role;

DROP TABLE IF EXISTS public.study_buddy_alerts;

CREATE OR REPLACE FUNCTION public.admin_metrics(p_include_team BOOLEAN DEFAULT false)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    today DATE := (now() AT TIME ZONE 'America/Edmonton')::date;
    -- When the first event was logged, by anyone: nothing before this was recorded
    since TIMESTAMPTZ := (SELECT min(created_at) FROM public.usage_events);
    since_day DATE := (since AT TIME ZONE 'America/Edmonton')::date;
    result JSONB;
BEGIN
    IF me IS NULL OR NOT EXISTS (SELECT 1 FROM public.metrics_admins WHERE user_id = me) THEN
        RAISE EXCEPTION 'Not allowed.';
    END IF;

    WITH people AS (
        SELECT u.id, u.created_at
        FROM auth.users u
        WHERE p_include_team OR NOT EXISTS (SELECT 1 FROM public.metrics_admins a WHERE a.user_id = u.id)
    ),
    -- When each person first saved a school deadline, and how many courses they have this term
    -- ("this term": a deadline from 30 days ago on, so last term's courses drop off)
    per_person AS (
        SELECT p.id, p.created_at,
               (SELECT min(d.created_at) FROM public.deadlines d
                 WHERE d.user_id = p.id AND d.course IS NOT NULL) AS first_school_at,
               (SELECT count(DISTINCT d.course) FROM public.deadlines d
                 WHERE d.user_id = p.id AND d.course IS NOT NULL AND d.date >= today - 30) AS courses
        FROM people p
    ),
    events AS (
        SELECT e.* FROM public.usage_events e JOIN people p ON p.id = e.user_id
    ),
    opens AS (
        SELECT user_id, created_at, (created_at AT TIME ZONE 'America/Edmonton')::date AS day
        FROM events WHERE name = 'app_open'
    ),
    recent AS (
        SELECT * FROM events WHERE created_at >= now() - INTERVAL '30 days'
    )
    SELECT jsonb_build_object(
        'generated_at', now(),
        'counting_since', since,
        'include_team', p_include_team,
        'users', (SELECT count(*) FROM per_person),
        'new_7d', (SELECT count(*) FROM per_person WHERE created_at >= now() - INTERVAL '7 days'),
        'activated', (SELECT count(*) FROM per_person WHERE first_school_at IS NOT NULL),
        -- Signed up in the last 30 days (at least a day ago), and saved a school deadline within 24 hours
        'activation_24h', (
            SELECT jsonb_build_object(
                'cohort', count(*),
                'activated', count(*) FILTER (WHERE first_school_at <= created_at + INTERVAL '24 hours'))
            FROM per_person
            WHERE created_at BETWEEN now() - INTERVAL '30 days' AND now() - INTERVAL '24 hours'),
        'active_today', (SELECT count(DISTINCT user_id) FROM opens WHERE day = today),
        'active_7d', (SELECT count(DISTINCT user_id) FROM opens WHERE day > today - 7),
        'active_30d', (SELECT count(DISTINCT user_id) FROM opens WHERE day > today - 30),
        -- Came back in their second week / fifth week. Cohorts are only people old enough to have had the chance,
        -- and whose return window started after counting began, so visits we never recorded don't count as not
        -- coming back.
        'week1_retention', (
            SELECT jsonb_build_object(
                'cohort', count(*),
                'returned', count(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM opens o WHERE o.user_id = pp.id
                      AND o.created_at >= pp.created_at + INTERVAL '7 days'
                      AND o.created_at < pp.created_at + INTERVAL '14 days')))
            FROM per_person pp
            WHERE created_at BETWEEN now() - INTERVAL '60 days' AND now() - INTERVAL '14 days'
              AND created_at + INTERVAL '7 days' >= since),
        'week4_retention', (
            SELECT jsonb_build_object(
                'cohort', count(*),
                'returned', count(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM opens o WHERE o.user_id = pp.id
                      AND o.created_at >= pp.created_at + INTERVAL '28 days'
                      AND o.created_at < pp.created_at + INTERVAL '35 days')))
            FROM per_person pp
            WHERE created_at BETWEEN now() - INTERVAL '120 days' AND now() - INTERVAL '35 days'
              AND created_at + INTERVAL '28 days' >= since),
        -- How many people have 1, 2, 3, 4 or 5+ courses this term
        'courses_per_person', (
            SELECT jsonb_build_object(
                '1', count(*) FILTER (WHERE courses = 1),
                '2', count(*) FILTER (WHERE courses = 2),
                '3', count(*) FILTER (WHERE courses = 3),
                '4', count(*) FILTER (WHERE courses = 4),
                '5+', count(*) FILTER (WHERE courses >= 5),
                'average', round(avg(courses) FILTER (WHERE courses > 0), 1))
            FROM per_person),
        'push_people', (
            SELECT count(DISTINCT s.user_id) FROM public.push_subscriptions s JOIN people p ON p.id = s.user_id),
        -- The last 30 Edmonton days, oldest first. active is null for days before counting began (not recorded,
        -- which isn't the same as nobody).
        'daily', (
            SELECT jsonb_agg(jsonb_build_object(
                'date', d.day,
                'signups', (SELECT count(*) FROM per_person
                            WHERE (created_at AT TIME ZONE 'America/Edmonton')::date = d.day),
                'activated', (SELECT count(*) FROM per_person
                              WHERE (first_school_at AT TIME ZONE 'America/Edmonton')::date = d.day),
                'active', CASE WHEN since IS NULL OR d.day < since_day THEN NULL
                               ELSE (SELECT count(DISTINCT user_id) FROM opens WHERE day = d.day) END
            ) ORDER BY d.day)
            FROM generate_series(today - 29, today, INTERVAL '1 day') AS g(t),
                 LATERAL (SELECT g.t::date AS day) d),
        -- Uploads and imports in the last 30 days, by where the dates came from
        'parsing', (
            SELECT coalesce(jsonb_object_agg(src, stats), '{}'::jsonb) FROM (
                SELECT source AS src, jsonb_build_object(
                    'parsed', count(*) FILTER (WHERE name = 'parsed'),
                    'failed', count(*) FILTER (WHERE name = 'parse_failed'),
                    'saved', count(*) FILTER (WHERE name = 'review_saved'),
                    'found', coalesce(sum((counts->>'found')::int) FILTER (WHERE name = 'review_saved'), 0),
                    'removed', coalesce(sum((counts->>'removed')::int) FILTER (WHERE name = 'review_saved'), 0),
                    'renamed', coalesce(sum((counts->>'renamed')::int) FILTER (WHERE name = 'review_saved'), 0),
                    'undated', coalesce(sum((counts->>'undated')::int) FILTER (WHERE name = 'review_saved'), 0),
                    'added', coalesce(sum((counts->>'added')::int) FILTER (WHERE name = 'review_saved'), 0),
                    -- Saved exactly as found: nothing removed and no course renamed
                    'unchanged', count(*) FILTER (WHERE name = 'review_saved'
                        AND coalesce((counts->>'removed')::int, 0) = 0
                        AND coalesce((counts->>'renamed')::int, 0) = 0)
                ) AS stats
                FROM recent
                WHERE name IN ('parsed', 'parse_failed', 'review_saved') AND source IS NOT NULL
                GROUP BY source
            ) s),
        'library_live', (SELECT count(*) FROM public.shared_syllabi WHERE last_deadline >= today),
        -- The 15 courses with the most students this term: how dense each one is for the library and study buddy
        'top_courses', (
            SELECT coalesce(jsonb_agg(c ORDER BY (c->>'students')::int DESC, c->>'course'), '[]'::jsonb) FROM (
                SELECT jsonb_build_object(
                    'course', d.course,
                    'students', count(DISTINCT d.user_id),
                    'waiting', (SELECT count(*) FROM public.study_requests r WHERE r.course = d.course),
                    'shared', (SELECT count(*) FROM public.shared_syllabi s
                               WHERE s.course = d.course AND s.last_deadline >= today)
                ) AS c
                FROM public.deadlines d JOIN people p ON p.id = d.user_id
                WHERE d.course IS NOT NULL AND d.date >= today - 30
                GROUP BY d.course
                ORDER BY count(DISTINCT d.user_id) DESC, d.course
                LIMIT 15
            ) t),
        -- Matches and both_wrote are pair-only. Messages counts pair and group posts by included senders.
        'study_buddy', (
            SELECT jsonb_build_object(
                'waiting', (SELECT count(*) FROM public.study_requests r JOIN people p ON p.id = r.user_id),
                'matches', count(*),
                'both_wrote', count(*) FILTER (WHERE
                    EXISTS (SELECT 1 FROM public.study_messages x WHERE x.conversation_id = c.id AND x.sender = m.user_a)
                    AND EXISTS (SELECT 1 FROM public.study_messages x WHERE x.conversation_id = c.id AND x.sender = m.user_b)),
                'messages', (SELECT count(*) FROM public.study_messages x JOIN people p ON p.id = x.sender
                             WHERE x.created_at >= now() - INTERVAL '30 days'))
            FROM public.study_matches m
            JOIN people a ON a.id = m.user_a
            JOIN people b ON b.id = m.user_b
            LEFT JOIN public.conversations c ON c.match_id = m.id
            WHERE m.created_at >= now() - INTERVAL '30 days'),
        -- Where new accounts came from, all time
        'sources', (
            SELECT coalesce(jsonb_object_agg(source, n), '{}'::jsonb) FROM (
                SELECT source, count(*) AS n FROM events
                WHERE name = 'signup_source' AND source IS NOT NULL
                GROUP BY source
            ) s)
    ) INTO result;

    RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_metrics(BOOLEAN) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_metrics(BOOLEAN) TO authenticated;

COMMIT;
