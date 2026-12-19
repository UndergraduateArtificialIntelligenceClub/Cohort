-- Tests for Lock in: supabase/migrations/20270116100000_lock_in.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_lock_in.sql`.
--
-- It adds seven test users (Ana, Ben, Cal, Dee, Eli, Fay, Gus). Everything is in one transaction that is rolled
-- back at the end, so nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000007a0', 'test-lockin-a@ualberta.ca', '{"full_name": "Ana Test"}'),
    ('00000000-0000-4000-8000-0000000007a1', 'test-lockin-b@ualberta.ca', '{"full_name": "Ben Test"}'),
    ('00000000-0000-4000-8000-0000000007a2', 'test-lockin-c@ualberta.ca', '{"full_name": "Cal Test"}'),
    ('00000000-0000-4000-8000-0000000007a3', 'test-lockin-d@ualberta.ca', '{"full_name": "Dee Test"}'),
    ('00000000-0000-4000-8000-0000000007a4', 'test-lockin-e@ualberta.ca', '{"full_name": "Eli Test"}'),
    ('00000000-0000-4000-8000-0000000007a5', 'test-lockin-f@ualberta.ca', '{"full_name": "Fay Test"}'),
    ('00000000-0000-4000-8000-0000000007a6', 'test-lockin-g@ualberta.ca', '{"full_name": "Gus Test"}');

-- Ana and Ben are study buddies in a course; Ana and Cal are friends (no course). Dee, Eli, Fay and Gus are
-- classmates Ana has no chat with.
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
    ('TEST 901', '00000000-0000-4000-8000-0000000007a0', '00000000-0000-4000-8000-0000000007a1', 'Ana', 'Ben'),
    (NULL, '00000000-0000-4000-8000-0000000007a2', '00000000-0000-4000-8000-0000000007a0', 'Cal', 'Ana');

INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text) VALUES
    ('00000000-0000-4000-8000-00000000d7a0', '00000000-0000-4000-8000-0000000007a0', 'TEST 901', 'Secret essay title', '2027-01-25', 'assignment', 'x'),
    ('00000000-0000-4000-8000-00000000d7a1', '00000000-0000-4000-8000-0000000007a0', 'TEST 902', 'Quiz 1', '2027-01-26', 'quiz', 'x'),
    ('00000000-0000-4000-8000-00000000d7a2', '00000000-0000-4000-8000-0000000007a0', NULL, 'Dentist', '2027-01-27', 'personal', NULL),
    ('00000000-0000-4000-8000-00000000d7b0', '00000000-0000-4000-8000-0000000007a1', 'TEST 901', 'Assignment 3', '2027-01-25', 'assignment', 'x'),
    ('00000000-0000-4000-8000-00000000d7d0', '00000000-0000-4000-8000-0000000007a3', 'TEST 901', 'Assignment 3', '2027-01-25', 'assignment', 'x');

-- Acts as one of the test users for auth.uid()
CREATE FUNCTION pg_temp.act_as(p_user UUID)
RETURNS void
LANGUAGE sql
AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- The error a call raises, or null
CREATE FUNCTION pg_temp.error_of(p_sql TEXT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLERRM;
END;
$$;

-- An Edmonton wall-clock time as a moment, whatever Edmonton's offset is
CREATE FUNCTION pg_temp.at(p_when TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE sql
AS $$
    SELECT p_when::TIMESTAMP AT TIME ZONE 'America/Edmonton';
$$;

-- How many "lock_in" pings a person has been sent. As the owner: the app can only see its own channel's.
CREATE FUNCTION pg_temp.pings(p_user UUID)
RETURNS INT
LANGUAGE sql
SECURITY DEFINER
AS $$
    SELECT count(*)::INT FROM realtime.messages WHERE topic = 'user:' || p_user AND event = 'lock_in';
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

-- ===== Starting, extending and ending, as the app does =====
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a UUID := '00000000-0000-4000-8000-0000000007a0';
    b UUID := '00000000-0000-4000-8000-0000000007a1';
    c UUID := '00000000-0000-4000-8000-0000000007a2';
    d UUID := '00000000-0000-4000-8000-0000000007a3';
    got JSONB;
    err TEXT;
BEGIN
    PERFORM pg_temp.act_as(a);

    err := pg_temp.error_of('SELECT public.start_lock_in(5)');
    IF err IS DISTINCT FROM 'Pick a length from 10 minutes to 4 hours.' THEN RAISE EXCEPTION 'FAIL: 5 minutes was allowed: %', err; END IF;
    err := pg_temp.error_of('SELECT public.start_lock_in(241)');
    IF err IS DISTINCT FROM 'Pick a length from 10 minutes to 4 hours.' THEN RAISE EXCEPTION 'FAIL: 241 minutes was allowed: %', err; END IF;
    err := pg_temp.error_of($q$SELECT public.start_lock_in(50, '00000000-0000-4000-8000-00000000d7b0')$q$);
    IF err IS DISTINCT FROM 'That deadline was not found.' THEN RAISE EXCEPTION 'FAIL: locked in on someone else''s deadline: %', err; END IF;
    err := pg_temp.error_of($q$SELECT public.start_lock_in(50, NULL, 'ZZZZ 999')$q$);
    IF err IS DISTINCT FROM 'Pick one of your own courses.' THEN RAISE EXCEPTION 'FAIL: locked in on a course that isn''t mine: %', err; END IF;

    -- A course of mine, typed loosely
    got := public.start_lock_in(50, NULL, 'test901');
    IF got ->> 'course' IS DISTINCT FROM 'TEST 901' THEN RAISE EXCEPTION 'FAIL: course wasn''t normalized: %', got; END IF;
    IF pg_temp.pings(b) <> 1 OR pg_temp.pings(c) <> 1 THEN RAISE EXCEPTION 'FAIL: the people I chat with weren''t pinged'; END IF;
    IF pg_temp.pings(d) <> 0 OR pg_temp.pings(a) <> 0 THEN RAISE EXCEPTION 'FAIL: a ping went to someone it shouldn''t'; END IF;

    -- Ben sees me, with the course and never the deadline's name
    PERFORM pg_temp.act_as(b);
    got := public.lock_in_state();
    IF jsonb_array_length(got -> 'live') <> 1 OR got #>> '{live,0,name}' <> 'Ana' OR got #>> '{live,0,course}' <> 'TEST 901' THEN
        RAISE EXCEPTION 'FAIL: Ben should see Ana locked in on TEST 901: %', got -> 'live';
    END IF;
    IF got::TEXT LIKE '%Secret essay%' OR got #> '{live,0}' ? 'deadline_id' THEN RAISE EXCEPTION 'FAIL: a deadline leaked to a friend'; END IF;
    -- Dee has no chat with me: not by name, and one person isn't a count
    PERFORM pg_temp.act_as(d);
    got := public.lock_in_state();
    IF jsonb_array_length(got -> 'live') <> 0 OR jsonb_array_length(got -> 'courses') <> 0 THEN
        RAISE EXCEPTION 'FAIL: Dee saw something: %', got;
    END IF;

    -- Starting again ends the first. A deadline gives its course; a personal one gives none.
    PERFORM pg_temp.act_as(a);
    got := public.start_lock_in(25, '00000000-0000-4000-8000-00000000d7a0');
    IF got ->> 'course' IS DISTINCT FROM 'TEST 901' OR got ->> 'deadline_id' IS NULL THEN RAISE EXCEPTION 'FAIL: deadline lock-in: %', got; END IF;
    got := public.start_lock_in(25, '00000000-0000-4000-8000-00000000d7a2');
    IF got ->> 'course' IS NOT NULL THEN RAISE EXCEPTION 'FAIL: a personal item got a course: %', got; END IF;
    IF (SELECT count(*) FROM public.lock_ins WHERE ends_at > now()) <> 1 THEN RAISE EXCEPTION 'FAIL: more than one session running'; END IF;
    IF (SELECT count(*) FROM public.lock_ins) <> 3 THEN RAISE EXCEPTION 'FAIL: I should be able to read my own 3 sessions'; END IF;
    PERFORM pg_temp.act_as(b);
    got := public.lock_in_state();
    IF got #>> '{live,0,course}' IS NOT NULL OR got::TEXT LIKE '%Dentist%' THEN RAISE EXCEPTION 'FAIL: a personal item showed: %', got -> 'live'; END IF;
    IF (SELECT count(*) FROM public.lock_ins) <> 0 THEN RAISE EXCEPTION 'FAIL: Ben can read Ana''s sessions directly'; END IF;

    -- Hidden: nobody sees it, and nobody is pinged once the visible one before it has been cleared
    PERFORM pg_temp.act_as(a);
    PERFORM public.end_lock_in();
    PERFORM public.start_lock_in(50, NULL, NULL, true);
    IF pg_temp.pings(b) <> 4 THEN RAISE EXCEPTION 'FAIL: expected 4 pings to Ben so far, got %', pg_temp.pings(b); END IF;
    PERFORM pg_temp.act_as(b);
    got := public.lock_in_state();
    IF jsonb_array_length(got -> 'live') <> 0 THEN RAISE EXCEPTION 'FAIL: a hidden session showed: %', got -> 'live'; END IF;

    -- "+25 min" stops at 4 hours from the start
    PERFORM pg_temp.act_as(a);
    PERFORM public.extend_lock_in(120);
    PERFORM public.extend_lock_in(120);
    got := public.extend_lock_in(120);
    IF (got ->> 'ends_at')::TIMESTAMPTZ - (got ->> 'started_at')::TIMESTAMPTZ <> interval '4 hours' THEN
        RAISE EXCEPTION 'FAIL: a session ran past 4 hours: %', got;
    END IF;
    IF pg_temp.pings(b) <> 4 THEN RAISE EXCEPTION 'FAIL: a hidden session pinged'; END IF;

    -- End, and End again
    got := public.end_lock_in();
    IF got IS NULL OR (got ->> 'ends_at')::TIMESTAMPTZ > now() THEN RAISE EXCEPTION 'FAIL: End didn''t end it: %', got; END IF;
    IF public.end_lock_in() IS NOT NULL THEN RAISE EXCEPTION 'FAIL: End with nothing running returned something'; END IF;
    err := pg_temp.error_of('SELECT public.extend_lock_in(25)');
    IF err IS DISTINCT FROM 'You''re not locked in right now.' THEN RAISE EXCEPTION 'FAIL: extended nothing: %', err; END IF;

    -- The table can't be written from the app, and the pieces behind it can't be called
    err := pg_temp.error_of($q$INSERT INTO public.lock_ins (user_id, ends_at) VALUES ('00000000-0000-4000-8000-0000000007a0', now() + interval '1 hour')$q$);
    IF err IS NULL THEN RAISE EXCEPTION 'FAIL: the app could insert a session'; END IF;
    err := pg_temp.error_of($q$UPDATE public.lock_ins SET ends_at = started_at + interval '4 hours'$q$);
    IF err IS NULL THEN RAISE EXCEPTION 'FAIL: the app could change a session'; END IF;
    err := pg_temp.error_of($q$SELECT public.lock_in_state_at('00000000-0000-4000-8000-0000000007a1', now())$q$);
    IF err IS NULL THEN RAISE EXCEPTION 'FAIL: the app could ask for someone else''s state'; END IF;
END;
$$;

-- Logged out: nothing
SET LOCAL ROLE anon;
DO $$
BEGIN
    IF pg_temp.error_of('SELECT public.lock_in_state()') IS NULL THEN RAISE EXCEPTION 'FAIL: anon could read lock-in state'; END IF;
    IF pg_temp.error_of('SELECT public.start_lock_in(50)') IS NULL THEN RAISE EXCEPTION 'FAIL: anon could lock in'; END IF;
END;
$$;
RESET ROLE;

-- ===== The numbers, at a fixed moment: Wednesday January 20, 2027, 3:00 PM in Edmonton =====
-- Only the test users' own, so running this on a database with real sessions never touches them
DELETE FROM public.lock_ins WHERE user_id::TEXT LIKE '00000000-0000-4000-8000-0000000007a%';

INSERT INTO public.lock_ins (user_id, course, started_at, ends_at, hidden) VALUES
    -- Ana: Monday 60, Tuesday 30, Wednesday 45 hidden, and running since 2:00 PM
    ('00000000-0000-4000-8000-0000000007a0', 'TEST 901', pg_temp.at('2027-01-18 10:00'), pg_temp.at('2027-01-18 11:00'), false),
    ('00000000-0000-4000-8000-0000000007a0', NULL,       pg_temp.at('2027-01-19 10:00'), pg_temp.at('2027-01-19 10:30'), false),
    ('00000000-0000-4000-8000-0000000007a0', 'TEST 902', pg_temp.at('2027-01-20 09:00'), pg_temp.at('2027-01-20 09:45'), true),
    ('00000000-0000-4000-8000-0000000007a0', 'TEST 901', pg_temp.at('2027-01-20 14:00'), pg_temp.at('2027-01-20 16:00'), false),
    -- Ben: last Saturday 120 (not this week), Sunday 50, Tuesday 20, a 3-minute one that counts for nothing,
    -- and running since 2:30 PM
    ('00000000-0000-4000-8000-0000000007a1', 'TEST 901', pg_temp.at('2027-01-16 10:00'), pg_temp.at('2027-01-16 12:00'), false),
    ('00000000-0000-4000-8000-0000000007a1', 'TEST 901', pg_temp.at('2027-01-17 20:00'), pg_temp.at('2027-01-17 20:50'), false),
    ('00000000-0000-4000-8000-0000000007a1', 'TEST 901', pg_temp.at('2027-01-19 09:00'), pg_temp.at('2027-01-19 09:20'), false),
    ('00000000-0000-4000-8000-0000000007a1', 'TEST 901', pg_temp.at('2027-01-20 08:00'), pg_temp.at('2027-01-20 08:03'), false),
    ('00000000-0000-4000-8000-0000000007a1', 'TEST 901', pg_temp.at('2027-01-20 14:30'), pg_temp.at('2027-01-20 15:30'), false),
    -- Cal: 14 hours on Monday, of which 12 count
    ('00000000-0000-4000-8000-0000000007a2', NULL, pg_temp.at('2027-01-18 00:00'), pg_temp.at('2027-01-18 04:00'), false),
    ('00000000-0000-4000-8000-0000000007a2', NULL, pg_temp.at('2027-01-18 04:00'), pg_temp.at('2027-01-18 08:00'), false),
    ('00000000-0000-4000-8000-0000000007a2', NULL, pg_temp.at('2027-01-18 08:00'), pg_temp.at('2027-01-18 12:00'), false),
    ('00000000-0000-4000-8000-0000000007a2', NULL, pg_temp.at('2027-01-18 12:00'), pg_temp.at('2027-01-18 14:00'), false),
    -- Dee and Eli, classmates in TEST 901, are at it now. Fay is alone on TEST 902, and Gus is there hidden.
    ('00000000-0000-4000-8000-0000000007a3', 'TEST 901', pg_temp.at('2027-01-20 14:50'), pg_temp.at('2027-01-20 15:40'), false),
    ('00000000-0000-4000-8000-0000000007a4', 'TEST 901', pg_temp.at('2027-01-20 14:50'), pg_temp.at('2027-01-20 15:40'), false),
    ('00000000-0000-4000-8000-0000000007a5', 'TEST 902', pg_temp.at('2027-01-20 14:50'), pg_temp.at('2027-01-20 15:40'), false),
    ('00000000-0000-4000-8000-0000000007a6', 'TEST 902', pg_temp.at('2027-01-20 14:50'), pg_temp.at('2027-01-20 15:40'), true);

DO $$
DECLARE
    a UUID := '00000000-0000-4000-8000-0000000007a0';
    b UUID := '00000000-0000-4000-8000-0000000007a1';
    d UUID := '00000000-0000-4000-8000-0000000007a3';
    t TIMESTAMPTZ := pg_temp.at('2027-01-20 15:00');
    got JSONB;
BEGIN
    got := public.lock_in_state_at(a, t);

    -- Mine: running, and the last finished one is this morning's hidden 45 minutes
    IF got #>> '{mine,course}' <> 'TEST 901' OR (got #>> '{last,minutes}')::INT <> 45 THEN RAISE EXCEPTION 'FAIL: mine/last: %', got; END IF;
    -- My own numbers count the hidden one: today 60 + 45, this week 60 + 30 + 105, three days in a row
    IF got -> 'my' <> '{"today": 105, "week": 195, "streak": 3, "sessions": 4}'::JSONB THEN RAISE EXCEPTION 'FAIL: my numbers: %', got -> 'my'; END IF;

    -- By name: only Ben, who I chat with and who's at it. Two days in a row together (Tuesday, today).
    IF jsonb_array_length(got -> 'live') <> 1 OR got #>> '{live,0,name}' <> 'Ben' OR (got #>> '{live,0,streak}')::INT <> 2 THEN
        RAISE EXCEPTION 'FAIL: live: %', got -> 'live';
    END IF;
    -- By count: TEST 901 has Ben, Dee and Eli. TEST 902 has one person showing (Fay), which isn't enough.
    IF got -> 'courses' <> '[{"course": "TEST 901", "count": 3}]'::JSONB THEN RAISE EXCEPTION 'FAIL: course counts: %', got -> 'courses'; END IF;

    -- The week: Cal's 14 hours are capped at 12, mine leave out the hidden 45, Ben's leave out last Saturday
    -- and the 3-minute one
    IF (SELECT jsonb_agg(jsonb_build_array(r ->> 'name', (r ->> 'minutes')::INT, (r ->> 'streak')::INT, (r ->> 'live')::BOOLEAN))
        FROM jsonb_array_elements(got -> 'board') r)
       <> '[["Cal", 720, 0, false], ["You", 150, 0, true], ["Ben", 100, 2, true]]'::JSONB THEN
        RAISE EXCEPTION 'FAIL: board: %', got -> 'board';
    END IF;
    IF (got ->> 'friends')::INT <> 2 THEN RAISE EXCEPTION 'FAIL: friends: %', got -> 'friends'; END IF;

    -- Dee has no chats: nobody by name, but TEST 901 has three others (Ana, Ben, Eli)
    got := public.lock_in_state_at(d, t);
    IF jsonb_array_length(got -> 'live') <> 0 OR got -> 'courses' <> '[{"course": "TEST 901", "count": 3}]'::JSONB THEN
        RAISE EXCEPTION 'FAIL: Dee''s view: %', got;
    END IF;
    IF jsonb_array_length(got -> 'board') <> 1 OR got #>> '{board,0,name}' <> 'You' THEN RAISE EXCEPTION 'FAIL: Dee''s board: %', got -> 'board'; END IF;

    -- A day without one breaks the streak: on Friday, Tuesday and Wednesday together are over
    got := public.lock_in_state_at(a, pg_temp.at('2027-01-22 15:00'));
    IF (got #>> '{my,streak}')::INT <> 0 OR (got #>> '{board,0,streak}')::INT <> 0 THEN RAISE EXCEPTION 'FAIL: a streak outlived a missed day: %', got; END IF;
    -- ...but on Thursday, before anyone has locked in, it's still alive
    got := public.lock_in_state_at(a, pg_temp.at('2027-01-21 09:00'));
    IF (got #>> '{my,streak}')::INT <> 3 THEN RAISE EXCEPTION 'FAIL: a streak died before the day was over: %', got -> 'my'; END IF;

    -- Unmatching (or a block, which ends the chat too) ends it: Ben is gone by name
    UPDATE public.study_matches SET ended_at = t WHERE b IN (user_a, user_b);
    got := public.lock_in_state_at(a, t);
    IF jsonb_array_length(got -> 'live') <> 0 OR got::TEXT LIKE '%Ben%' THEN RAISE EXCEPTION 'FAIL: Ben still shows after the chat ended: %', got; END IF;
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
