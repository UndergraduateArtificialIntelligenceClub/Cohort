-- Friends: connect with someone through your invite link or QR code, outside any course.
-- Run after 20261210100000_cooked_poll_courses.sql. Safe to run twice.
--
-- A friend chat is a pair chat (study_matches + its conversation) with no course. Like personal deadlines,
-- course IS NULL is the only marker, so everything that already works on pair chats works on friends without
-- a second copy: messages, replies, reactions, files, read state, the badge, pushes, the picture and bio (only
-- to active chats), block, report and "Remove friend" (end_study_match, the same as Unmatch).
-- Anything keyed on course skips them on its own, because course = 'CMPUT 174' is never true for NULL:
-- matching, its limits and rematch rules, group invitations and study group seats.
--
-- The link: mycohort.ca/i/<code>, one per person, kept until they make a new one, which turns the old one off.
-- No expiry and no limit on how many people use it (the team's call for now). A code is 10 characters from 32
-- (50 bits), so guessing one isn't practical and there's no attempt counter. Only logged-in accounts, which
-- are all @ualberta.ca, can look a code up, so an invitation stays on campus.
--
-- What opening a link shows: the inviter's first name and the picture they picked (lib/avatar.ts). That's the
-- one place a picture shows to someone you don't have a chat with yet; the inviter chose to hand out the link.
-- Never their email, and nothing when the link is turned off or either of you blocked the other.
--
-- Rules when accepting:
-- - Not your own link, and not between two people where either blocked the other (it just says the link
--   doesn't work, so nobody learns they were blocked).
-- - Already chatting (as friends or study buddies in a course): opens that chat instead of a second one.
-- - After a friend chat ends, the same link can't start it again. The owner sends a new link if they want to.
-- - At most 50 friends at once each (public.max_friends(), MAX_FRIENDS in frontend/src/lib/friends.ts). Course study
--   buddies don't count toward it, even after the course is over.
-- The accepting person is user_a and has already "read" the new chat, so only the inviter gets the
-- "Ben joined from your link" push (send-notifications/compose.ts).

BEGIN;

-- ===== A pair chat with no course is a friend chat =====
ALTER TABLE public.study_matches ALTER COLUMN course DROP NOT NULL;
ALTER TABLE public.conversations ALTER COLUMN course DROP NOT NULL;
-- Groups always belong to a course
ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_course_check;
ALTER TABLE public.conversations ADD CONSTRAINT conversations_course_check CHECK (course IS NOT NULL OR kind = 'pair');
-- A report about a friend has no course
ALTER TABLE public.study_buddy_reports ALTER COLUMN course DROP NOT NULL;

-- Friends at once, per person. MAX_FRIENDS in frontend/src/lib/friends.ts must match.
CREATE OR REPLACE FUNCTION public.max_friends()
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT 50;
$$;

-- ===== Invite links =====
CREATE TABLE IF NOT EXISTS public.friend_links (
    user_id UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    -- No 0/O or 1/I, so a code read off a screen can't be mistyped. Same alphabet as new_friend_code().
    code TEXT NOT NULL UNIQUE CHECK (code ~ '^[2-9A-HJ-NP-Z]{10}$'),
    -- When this code was made. A friend chat that ended after this can't be started again with it.
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Only through the functions below: nobody can list codes or see whose a code is
ALTER TABLE public.friend_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.friend_links FROM PUBLIC, anon, authenticated;

-- 10 random characters. Bytes 0-5 and 10-13 of a v4 UUID are fully random, and 256 is a multiple of 32, so
-- every character is equally likely.
CREATE OR REPLACE FUNCTION public.new_friend_code()
RETURNS TEXT
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
    SELECT string_agg(substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 1 + get_byte(r.bytes, i) % 32, 1), '' ORDER BY i)
    FROM (SELECT uuid_send(gen_random_uuid()) AS bytes) r
    CROSS JOIN unnest(ARRAY[0, 1, 2, 3, 4, 5, 10, 11, 12, 13]) i;
$$;

-- My link's code, made the first time it's asked for. p_new makes a new one, which turns the old one off.
CREATE OR REPLACE FUNCTION public.my_friend_link(p_new BOOLEAN DEFAULT false)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    result TEXT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    LOOP
        BEGIN
            IF p_new THEN
                INSERT INTO public.friend_links (user_id, code) VALUES (me, public.new_friend_code())
                ON CONFLICT (user_id) DO UPDATE SET code = EXCLUDED.code, created_at = clock_timestamp();
            ELSE
                -- Two first visits at once both get the one code, not one each
                INSERT INTO public.friend_links (user_id, code) VALUES (me, public.new_friend_code())
                ON CONFLICT (user_id) DO NOTHING;
            END IF;
            EXIT;
        EXCEPTION WHEN unique_violation THEN
            -- Someone else already has this code (about one chance in a quadrillion): pick another
        END;
    END LOOP;

    SELECT code INTO result FROM public.friend_links WHERE user_id = me;
    RETURN result;
END;
$$;

-- What a code means for this person. Used by the preview and by accepting, so both say the same thing.
-- status: ok, mine (my own link), already (we have an active chat: conversation_id), you_full, they_full,
-- gone (no such code, turned off, a block either way, or a friend chat that ended since the link was made).
CREATE OR REPLACE FUNCTION public.friend_link_check(p_me UUID, p_code TEXT)
RETURNS TABLE (status TEXT, owner_id UUID, conversation_id BIGINT)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    link public.friend_links;
    chat BIGINT;
BEGIN
    SELECT * INTO link FROM public.friend_links WHERE code = upper(btrim(coalesce(p_code, '')));
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'gone'::TEXT, NULL::UUID, NULL::BIGINT;
        RETURN;
    END IF;
    IF link.user_id = p_me THEN
        RETURN QUERY SELECT 'mine'::TEXT, link.user_id, NULL::BIGINT;
        RETURN;
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.study_blocks b
        WHERE (b.blocker = p_me AND b.blocked = link.user_id) OR (b.blocker = link.user_id AND b.blocked = p_me)
    ) THEN
        RETURN QUERY SELECT 'gone'::TEXT, NULL::UUID, NULL::BIGINT;
        RETURN;
    END IF;

    -- A chat we already have: the friend one if there is one, else the newest course one
    SELECT c.id INTO chat
    FROM public.study_matches m
    JOIN public.conversations c ON c.match_id = m.id
    WHERE m.ended_at IS NULL
      AND ((m.user_a = p_me AND m.user_b = link.user_id) OR (m.user_a = link.user_id AND m.user_b = p_me))
    ORDER BY (m.course IS NULL) DESC, m.created_at DESC
    LIMIT 1;
    IF chat IS NOT NULL THEN
        RETURN QUERY SELECT 'already'::TEXT, link.user_id, chat;
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.study_matches m
        WHERE m.course IS NULL AND m.ended_at >= link.created_at
          AND ((m.user_a = p_me AND m.user_b = link.user_id) OR (m.user_a = link.user_id AND m.user_b = p_me))
    ) THEN
        RETURN QUERY SELECT 'gone'::TEXT, NULL::UUID, NULL::BIGINT;
        RETURN;
    END IF;

    IF (SELECT count(*) FROM public.study_matches m
        WHERE m.course IS NULL AND m.ended_at IS NULL AND p_me IN (m.user_a, m.user_b)) >= public.max_friends() THEN
        RETURN QUERY SELECT 'you_full'::TEXT, link.user_id, NULL::BIGINT;
        RETURN;
    END IF;
    IF (SELECT count(*) FROM public.study_matches m
        WHERE m.course IS NULL AND m.ended_at IS NULL AND link.user_id IN (m.user_a, m.user_b)) >= public.max_friends() THEN
        RETURN QUERY SELECT 'they_full'::TEXT, link.user_id, NULL::BIGINT;
        RETURN;
    END IF;

    RETURN QUERY SELECT 'ok'::TEXT, link.user_id, NULL::BIGINT;
END;
$$;

-- The page an invite link opens (pages/Invite.tsx): whose link it is and what pressing Connect would do.
-- First name and picture only while the link works for me; for "gone" and "mine" only the status.
CREATE OR REPLACE FUNCTION public.friend_link_preview(p_code TEXT)
RETURNS TABLE (status TEXT, first_name TEXT, emoji TEXT, color SMALLINT, photo TEXT, conversation_id BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT checked.status,
           CASE WHEN checked.status NOT IN ('gone', 'mine') THEN public.study_buddy_first_name(account.raw_user_meta_data) END,
           CASE WHEN checked.status NOT IN ('gone', 'mine') THEN profile.avatar_emoji END,
           CASE WHEN checked.status NOT IN ('gone', 'mine') THEN profile.avatar_color END,
           CASE WHEN checked.status NOT IN ('gone', 'mine') THEN profile.avatar_photo END,
           checked.conversation_id
    FROM public.friend_link_check(auth.uid(), p_code) checked
    LEFT JOIN auth.users account ON account.id = checked.owner_id
    LEFT JOIN public.profiles profile ON profile.user_id = checked.owner_id
    WHERE auth.uid() IS NOT NULL;
$$;

-- Connect: starts the friend chat and returns its conversation id (or the chat we already have).
CREATE OR REPLACE FUNCTION public.accept_friend_link(p_code TEXT)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    checked RECORD;
    new_match BIGINT;
    chat BIGINT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    -- Same lock as matching, blocking and groups, so a block or a second accept can't slip in between the
    -- checks and the insert, and the 50 can't be passed by accepting two links at once
    PERFORM public.lock_study_relationships();
    SELECT * INTO checked FROM public.friend_link_check(me, p_code);

    CASE checked.status
        WHEN 'already' THEN
            RETURN checked.conversation_id;
        WHEN 'mine' THEN
            RAISE EXCEPTION 'That''s your own link. Send it to a friend.';
        WHEN 'gone' THEN
            RAISE EXCEPTION 'This invite link doesn''t work anymore. Ask your friend for a new one.';
        WHEN 'you_full' THEN
            RAISE EXCEPTION 'You have % friends, the most at once. Remove one to add someone new.', public.max_friends();
        WHEN 'they_full' THEN
            RAISE EXCEPTION 'Your friend has % friends, the most at once.', public.max_friends();
        ELSE
            NULL;
    END CASE;

    -- I opened it just now, so it's only new for the person whose link it is
    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at)
    SELECT NULL, a.id, b.id,
        public.study_buddy_first_name(a.raw_user_meta_data),
        public.study_buddy_first_name(b.raw_user_meta_data),
        now()
    FROM auth.users a, auth.users b
    WHERE a.id = me AND b.id = checked.owner_id
    RETURNING id INTO new_match;

    SELECT id INTO chat FROM public.conversations WHERE match_id = new_match;
    RETURN chat;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.new_friend_code(), public.friend_link_check(UUID, TEXT)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.my_friend_link(BOOLEAN), public.friend_link_preview(TEXT),
    public.accept_friend_link(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_friend_link(BOOLEAN), public.friend_link_preview(TEXT),
    public.accept_friend_link(TEXT), public.max_friends() TO authenticated;

-- Admin metrics: same as the newest copy in 20261206140000_study_conversation_notifications_metrics.sql, except
-- study buddy matches leave out friend chats, which get their own count (friends added in the last 30 days).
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
        -- Matches and both_wrote are course pair chats only. Messages counts pair, friend and group posts by included senders.
        'study_buddy', (
            SELECT jsonb_build_object(
                'waiting', (SELECT count(*) FROM public.study_requests r JOIN people p ON p.id = r.user_id),
                'matches', count(*),
                'both_wrote', count(*) FILTER (WHERE
                    EXISTS (SELECT 1 FROM public.study_messages x WHERE x.conversation_id = c.id AND x.sender = m.user_a)
                    AND EXISTS (SELECT 1 FROM public.study_messages x WHERE x.conversation_id = c.id AND x.sender = m.user_b)),
                'messages', (SELECT count(*) FROM public.study_messages x JOIN people p ON p.id = x.sender
                             WHERE x.created_at >= now() - INTERVAL '30 days'),
                -- Friend chats started from an invite link
                'friends', (SELECT count(*) FROM public.study_matches f
                            JOIN people fa ON fa.id = f.user_a
                            JOIN people fb ON fb.id = f.user_b
                            WHERE f.course IS NULL AND f.created_at >= now() - INTERVAL '30 days'))
            FROM public.study_matches m
            JOIN people a ON a.id = m.user_a
            JOIN people b ON b.id = m.user_b
            LEFT JOIN public.conversations c ON c.match_id = m.id
            WHERE m.created_at >= now() - INTERVAL '30 days' AND m.course IS NOT NULL),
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
