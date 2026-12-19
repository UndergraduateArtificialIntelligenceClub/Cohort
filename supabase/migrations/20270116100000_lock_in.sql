-- Lock in: study with a timer running, and the people you chat with can see you're at it.
-- Run after 20270115100000_invite_contest_fair_count.sql. Safe to run twice.
--
-- Someone picks what they're working on (one of their deadlines, one of their courses, or nothing) and how long,
-- and presses Lock in. Until that time is up, or they press End:
--   - the people they share an active pair chat with (study buddies and friends) see their first name, the course
--     code and how long they've been at it. Never the deadline's name, and nothing for a personal item but
--     "locked in". It's the same audience that already sees their picture (study_buddy_avatars()).
--   - classmates see a count per course, never who: "6 classmates are locked in on CMPUT 204", and only from 2,
--     the same bar as classmate date changes.
--   - "Hide me" (hidden) keeps a session out of both, and off every board and streak anyone else sees.
--
-- A session is [started_at, ends_at). ends_at is set when it starts (the length they picked), moved later by
-- "+25 min" and earlier by End. There's no heartbeat: a phone put face down on the desk stops running the page, and
-- that's exactly when someone is studying. So the limits are what keep the numbers honest instead:
--   - 10 minutes to 4 hours a session, one at a time (lock_in_max_minutes())
--   - a session under 5 minutes counts for nothing (lock_in_min_minutes()): a mis-tap, or a look around
--   - at most 12 hours count per Edmonton day (lock_in_day_cap())
--   - 20 starts an hour
-- Lock in never pays coins and no quest or badge counts it, so leaving one running earns nothing
-- (CLAUDE.md, "Coins": made-up use must never earn faster than honest use).
--
-- The week board is the caller and the people they chat with, ranked by minutes since Sunday (Edmonton, the same
-- week as the calendar). A friend streak is how many days in a row both of you locked in for 10 minutes or more
-- (lock_in_streak_minutes()); it's still alive if the last such day was yesterday.
--
-- Live updates use the private per-person channel from 20261221100000_live_pings.sql: starting, ending or
-- extending a session that isn't hidden sends "lock_in" (no payload) to the people who can see it, and their app
-- asks lock_in_state() again. Constants here are repeated in frontend/src/lib/lockIn.ts; change them together.
--
-- To take all of this out again: supabase/scripts/undo_lock_in.sql.

BEGIN;

CREATE OR REPLACE FUNCTION public.lock_in_max_minutes() RETURNS INT
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 240; $$;

CREATE OR REPLACE FUNCTION public.lock_in_min_minutes() RETURNS INT
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 5; $$;

CREATE OR REPLACE FUNCTION public.lock_in_day_cap() RETURNS INT
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 720; $$;

CREATE OR REPLACE FUNCTION public.lock_in_streak_minutes() RETURNS INT
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 10; $$;

CREATE TABLE IF NOT EXISTS public.lock_ins (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    -- The course they're working on, stored normalized like everywhere else. NULL: a personal item, or just
    -- "studying". Never a made-up course (CLAUDE.md, "Personal items").
    course TEXT CHECK (course IS NULL OR (course = public.normalize_course(course) AND char_length(course) BETWEEN 1 AND 50)),
    -- The deadline they picked, only ever shown to them. Deleting the deadline keeps the session.
    deadline_id UUID REFERENCES public.deadlines (id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- When it's over: the length picked at the start, moved by "+25 min" and by End
    ends_at TIMESTAMPTZ NOT NULL,
    -- "Hide me": nobody else sees or counts this one
    hidden BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT lock_ins_span_check CHECK (ends_at >= started_at AND ends_at <= started_at + interval '4 hours')
);

CREATE INDEX IF NOT EXISTS lock_ins_user_idx ON public.lock_ins (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS lock_ins_ends_idx ON public.lock_ins (ends_at);

-- You can read your own sessions. Everything else, and every write, goes through the functions below.
ALTER TABLE public.lock_ins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lock_ins FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lock_ins TO authenticated;

DROP POLICY IF EXISTS "People read their own lock-ins" ON public.lock_ins;
CREATE POLICY "People read their own lock-ins" ON public.lock_ins
FOR SELECT TO authenticated
USING ((SELECT auth.uid()) = user_id);

-- Who sees someone locked in: everyone they share an active pair chat with. A block or an unmatch ends the chat
-- (study_matches.ended_at), so it ends this too.
CREATE OR REPLACE FUNCTION public.lock_in_circle(p_user UUID)
RETURNS UUID[]
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT coalesce(array_agg(DISTINCT CASE WHEN m.user_a = p_user THEN m.user_b ELSE m.user_a END), '{}')
    FROM public.study_matches m
    WHERE m.ended_at IS NULL AND p_user IN (m.user_a, m.user_b);
$$;

-- Minutes a session counts for so far: whole minutes up to now, and nothing for one that ended under 5 minutes
CREATE OR REPLACE FUNCTION public.lock_in_minutes(p_started TIMESTAMPTZ, p_ends TIMESTAMPTZ, p_now TIMESTAMPTZ DEFAULT now())
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_ends <= p_now AND p_ends - p_started < make_interval(mins => public.lock_in_min_minutes()) THEN 0
        ELSE greatest(0, floor(extract(EPOCH FROM (least(p_ends, p_now) - p_started)) / 60)::INT)
    END;
$$;

-- Minutes per person per Edmonton day (the day a session started), capped at lock_in_day_cap().
-- p_public: leave hidden sessions out, for anything someone else will see.
CREATE OR REPLACE FUNCTION public.lock_in_days(p_users UUID[], p_public BOOLEAN, p_since DATE, p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, day DATE, minutes INT)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT l.user_id,
           (l.started_at AT TIME ZONE 'America/Edmonton')::DATE,
           least(public.lock_in_day_cap(), sum(public.lock_in_minutes(l.started_at, l.ends_at, p_now)))::INT
    FROM public.lock_ins l
    WHERE l.user_id = ANY (p_users)
      AND (NOT p_public OR NOT l.hidden)
      AND l.started_at >= (p_since::TIMESTAMP AT TIME ZONE 'America/Edmonton')
      AND l.started_at <= p_now
    GROUP BY 1, 2;
$$;

-- One session as the app gets it. Only ever the caller's own.
CREATE OR REPLACE FUNCTION public.lock_in_json(p_row public.lock_ins)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'id', p_row.id,
        'course', p_row.course,
        'deadline_id', p_row.deadline_id,
        'started_at', p_row.started_at,
        'ends_at', p_row.ends_at,
        'hidden', p_row.hidden
    );
$$;

-- Lock in. p_deadline: one of my deadlines (its course is used). Otherwise p_course: one of my own courses.
-- Neither: just studying. A session still running is ended first, so there's only ever one.
CREATE OR REPLACE FUNCTION public.start_lock_in(
    p_minutes INT,
    p_deadline UUID DEFAULT NULL,
    p_course TEXT DEFAULT NULL,
    p_hidden BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    subject TEXT := nullif(public.normalize_course(coalesce(p_course, '')), '');
    picked UUID;
    was_seen BOOLEAN;
    session public.lock_ins;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF p_minutes IS NULL OR p_minutes < 10 OR p_minutes > public.lock_in_max_minutes() THEN
        RAISE EXCEPTION 'Pick a length from 10 minutes to 4 hours.';
    END IF;

    IF p_deadline IS NOT NULL THEN
        SELECT d.id, d.course INTO picked, subject
        FROM public.deadlines d WHERE d.id = p_deadline AND d.user_id = me;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That deadline was not found.';
        END IF;
    ELSIF subject IS NOT NULL THEN
        -- Only a course of your own: the people you chat with see this, and it's counted for that course
        IF NOT EXISTS (SELECT 1 FROM public.deadlines d WHERE d.user_id = me AND d.course = subject) THEN
            RAISE EXCEPTION 'Pick one of your own courses.';
        END IF;
    END IF;

    -- Two taps at once start one session, not two
    PERFORM pg_advisory_xact_lock(hashtext('cohort:lock-in:' || me::TEXT));

    IF (SELECT count(*) FROM public.lock_ins l WHERE l.user_id = me AND l.started_at > now() - interval '1 hour') >= 20 THEN
        RAISE EXCEPTION 'That''s a lot of starts. Try again in a bit.';
    END IF;

    SELECT bool_or(NOT l.hidden) INTO was_seen FROM public.lock_ins l WHERE l.user_id = me AND l.ends_at > now();
    UPDATE public.lock_ins l SET ends_at = greatest(l.started_at, now())
    WHERE l.user_id = me AND l.ends_at > now();

    INSERT INTO public.lock_ins (user_id, course, deadline_id, started_at, ends_at, hidden)
    VALUES (me, subject, picked, now(), now() + make_interval(mins => p_minutes), coalesce(p_hidden, false))
    RETURNING * INTO session;

    IF NOT session.hidden OR coalesce(was_seen, false) THEN
        PERFORM public.live_ping(public.lock_in_circle(me), 'lock_in');
    END IF;
    RETURN public.lock_in_json(session);
END;
$$;

-- End my session now. Returns it as it ended, or null when I wasn't locked in.
CREATE OR REPLACE FUNCTION public.end_lock_in()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    session public.lock_ins;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('cohort:lock-in:' || me::TEXT));

    WITH ended AS (
        UPDATE public.lock_ins l SET ends_at = greatest(l.started_at, now())
        WHERE l.user_id = me AND l.ends_at > now()
        RETURNING l.*
    )
    SELECT * INTO session FROM ended ORDER BY started_at DESC LIMIT 1;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF NOT session.hidden THEN
        PERFORM public.live_ping(public.lock_in_circle(me), 'lock_in');
    END IF;
    RETURN public.lock_in_json(session);
END;
$$;

-- "+25 min": keep going, up to 4 hours from the start
CREATE OR REPLACE FUNCTION public.extend_lock_in(p_minutes INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    session public.lock_ins;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF p_minutes IS NULL OR p_minutes < 5 OR p_minutes > 120 THEN
        RAISE EXCEPTION 'Add between 5 minutes and 2 hours.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('cohort:lock-in:' || me::TEXT));

    WITH longer AS (
        UPDATE public.lock_ins l
        SET ends_at = least(l.ends_at + make_interval(mins => p_minutes),
                            l.started_at + make_interval(mins => public.lock_in_max_minutes()))
        WHERE l.user_id = me AND l.ends_at > now()
        RETURNING l.*
    )
    SELECT * INTO session FROM longer ORDER BY started_at DESC LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'You''re not locked in right now.';
    END IF;

    IF NOT session.hidden THEN
        PERFORM public.live_ping(public.lock_in_circle(me), 'lock_in');
    END IF;
    RETURN public.lock_in_json(session);
END;
$$;

-- Everything the Lock in page shows, in one call:
--   mine     my running session, or null
--   last     my most recent finished one (for "Session complete" when it ran out while the app was closed)
--   live     people I chat with who are locked in now: first name, picture, course, since when, and our chat
--   courses  my courses with 2 or more other people locked in now: a count, never who
--   board    this week's minutes for me and the people I chat with, most first, with our friend streak
--   my       my own numbers, hidden sessions included: today, this week, my day streak, sessions ever
-- lock_in_state_at() works it out for one person at one moment (so the tests can pick the moment);
-- lock_in_state() is what the app calls: always the caller, always now.
CREATE OR REPLACE FUNCTION public.lock_in_state_at(me UUID, p_now TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    today DATE := (p_now AT TIME ZONE 'America/Edmonton')::DATE;
    -- Sunday, like the calendar grid (WEEK_START in frontend/src/lib/planner.ts)
    week_start DATE;
    circle UUID[];
    result JSONB;
BEGIN
    week_start := today - extract(DOW FROM today)::INT;
    circle := public.lock_in_circle(me);

    WITH
    -- The other person in each of my active pair chats, once each (the oldest chat when there are two)
    people AS (
        SELECT DISTINCT ON (other)
               CASE WHEN m.user_a = me THEN m.user_b ELSE m.user_a END AS other,
               CASE WHEN m.user_a = me THEN m.user_b_name ELSE m.user_a_name END AS name,
               c.id AS conversation_id
        FROM public.study_matches m
        LEFT JOIN public.conversations c ON c.match_id = m.id
        WHERE m.ended_at IS NULL AND me IN (m.user_a, m.user_b)
        ORDER BY other, m.id
    ),
    live_now AS (
        SELECT l.* FROM public.lock_ins l
        WHERE l.ends_at > p_now AND l.started_at <= p_now AND NOT l.hidden AND l.user_id <> me
    ),
    -- Days both of us locked in, as runs of days in a row
    seen_days AS (
        SELECT d.user_id, d.day FROM public.lock_in_days(circle || me, true, today - 120, p_now) d
        WHERE d.minutes >= public.lock_in_streak_minutes()
    ),
    together AS (
        SELECT f.user_id AS friend, f.day,
               f.day - (row_number() OVER (PARTITION BY f.user_id ORDER BY f.day))::INT AS run
        FROM seen_days f
        JOIN seen_days mine ON mine.user_id = me AND mine.day = f.day
        WHERE f.user_id <> me
    ),
    streaks AS (
        SELECT friend, count(*)::INT AS days FROM together
        GROUP BY friend, run
        HAVING max(day) >= today - 1
    ),
    week AS (
        SELECT d.user_id, sum(d.minutes)::INT AS minutes
        FROM public.lock_in_days(circle || me, true, week_start, p_now) d
        GROUP BY d.user_id
    ),
    -- My own numbers count my hidden sessions too
    my_days AS (
        SELECT d.day, d.minutes FROM public.lock_in_days(ARRAY[me], false, today - 400, p_now) d
    ),
    my_runs AS (
        SELECT day, day - (row_number() OVER (ORDER BY day))::INT AS run
        FROM my_days WHERE minutes >= public.lock_in_streak_minutes()
    ),
    my_streak AS (
        SELECT count(*)::INT AS days FROM my_runs GROUP BY run HAVING max(day) >= today - 1
    ),
    my_courses AS (
        SELECT DISTINCT d.course FROM public.deadlines d
        WHERE d.user_id = me AND d.course IS NOT NULL AND d.date >= today - 21
    )
    SELECT jsonb_build_object(
        'now', p_now,
        'mine', (
            SELECT public.lock_in_json(l) FROM public.lock_ins l
            WHERE l.user_id = me AND l.ends_at > p_now ORDER BY l.started_at DESC LIMIT 1),
        'last', (
            SELECT public.lock_in_json(l) || jsonb_build_object('minutes', public.lock_in_minutes(l.started_at, l.ends_at, p_now))
            FROM public.lock_ins l
            WHERE l.user_id = me AND l.ends_at <= p_now ORDER BY l.ends_at DESC LIMIT 1),
        'live', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                       'name', p.name,
                       'emoji', pr.avatar_emoji,
                       'color', pr.avatar_color,
                       'photo', pr.avatar_photo,
                       'course', l.course,
                       'started_at', l.started_at,
                       'ends_at', l.ends_at,
                       'conversation_id', p.conversation_id,
                       'streak', coalesce(s.days, 0)
                   ) ORDER BY l.started_at)
            FROM live_now l
            JOIN people p ON p.other = l.user_id
            LEFT JOIN public.profiles pr ON pr.user_id = l.user_id
            LEFT JOIN streaks s ON s.friend = l.user_id), '[]'::JSONB),
        'courses', coalesce((
            SELECT jsonb_agg(jsonb_build_object('course', n.course, 'count', n.people) ORDER BY n.people DESC, n.course)
            FROM (
                SELECT l.course, count(DISTINCT l.user_id)::INT AS people
                FROM live_now l
                JOIN my_courses mc ON mc.course = l.course
                GROUP BY l.course
                HAVING count(DISTINCT l.user_id) >= 2
            ) n), '[]'::JSONB),
        'board', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                       'name', b.name,
                       'emoji', b.emoji,
                       'color', b.color,
                       'photo', b.photo,
                       'minutes', b.minutes,
                       'me', b.is_me,
                       'streak', b.streak,
                       'live', b.live
                   ) ORDER BY b.minutes DESC, b.is_me DESC, b.name)
            FROM (
                SELECT p.name, pr.avatar_emoji AS emoji, pr.avatar_color AS color, pr.avatar_photo AS photo,
                       w.minutes, false AS is_me, coalesce(s.days, 0) AS streak,
                       EXISTS (SELECT 1 FROM live_now l WHERE l.user_id = p.other) AS live
                FROM people p
                JOIN week w ON w.user_id = p.other AND w.minutes > 0
                LEFT JOIN public.profiles pr ON pr.user_id = p.other
                LEFT JOIN streaks s ON s.friend = p.other
                UNION ALL
                SELECT 'You', pr.avatar_emoji, pr.avatar_color, pr.avatar_photo,
                       coalesce((SELECT w.minutes FROM week w WHERE w.user_id = me), 0), true, 0,
                       EXISTS (SELECT 1 FROM public.lock_ins l WHERE l.user_id = me AND l.ends_at > p_now AND NOT l.hidden)
                FROM (SELECT 1) one
                LEFT JOIN public.profiles pr ON pr.user_id = me
            ) b), '[]'::JSONB),
        'friends', (SELECT count(*)::INT FROM people),
        'my', jsonb_build_object(
            'today', coalesce((SELECT minutes FROM my_days WHERE day = today), 0),
            'week', coalesce((SELECT sum(minutes)::INT FROM my_days WHERE day >= week_start), 0),
            'streak', coalesce((SELECT days FROM my_streak), 0),
            'sessions', (
                SELECT count(*)::INT FROM public.lock_ins l
                WHERE l.user_id = me AND public.lock_in_minutes(l.started_at, l.ends_at, p_now) > 0)
        )
    ) INTO result;

    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.lock_in_state()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    RETURN public.lock_in_state_at(auth.uid(), now());
END;
$$;

-- Internal pieces: never called from the app
REVOKE EXECUTE ON FUNCTION public.lock_in_circle(UUID), public.lock_in_days(UUID[], BOOLEAN, DATE, TIMESTAMPTZ),
    public.lock_in_json(public.lock_ins), public.lock_in_state_at(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.start_lock_in(INT, UUID, TEXT, BOOLEAN), public.end_lock_in(),
    public.extend_lock_in(INT), public.lock_in_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_lock_in(INT, UUID, TEXT, BOOLEAN), public.end_lock_in(),
    public.extend_lock_in(INT), public.lock_in_state() TO authenticated;

COMMIT;
