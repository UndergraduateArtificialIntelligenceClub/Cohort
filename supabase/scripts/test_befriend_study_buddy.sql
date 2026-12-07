-- Tests for "Add as friend" from a study buddy chat: supabase/migrations/20261214110000_befriend_study_buddy.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_befriend_study_buddy.sql`.
--
-- It adds six named test users (Ada, Bea, Cy, Eve, Hal, Ivy) and, for the friend limit, max_friends() more.
-- Everything is in one transaction that is rolled back at the end, so nothing is kept. Run the whole file at once;
-- running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000003a0', 'test-befriend-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000003a1', 'test-befriend-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000003a2', 'test-befriend-c@ualberta.ca', '{"full_name": "Cy Test"}'),
    ('00000000-0000-4000-8000-0000000003a3', 'test-befriend-e@ualberta.ca', '{"full_name": "Eve Test"}'),
    ('00000000-0000-4000-8000-0000000003a6', 'test-befriend-h@ualberta.ca', '{"full_name": "Hal Test"}'),
    ('00000000-0000-4000-8000-0000000003a7', 'test-befriend-i@ualberta.ca', '{"full_name": "Ivy Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
    -- Ada and Bea: study buddies who become friends
    ('TEST 993', '00000000-0000-4000-8000-0000000003a0', '00000000-0000-4000-8000-0000000003a1', 'Ada', 'Bea'),
    -- Cy and Eve: study buddies, and already friends from an invite link
    ('TEST 993', '00000000-0000-4000-8000-0000000003a2', '00000000-0000-4000-8000-0000000003a3', 'Cy', 'Eve'),
    (NULL, '00000000-0000-4000-8000-0000000003a3', '00000000-0000-4000-8000-0000000003a2', 'Eve', 'Cy'),
    -- Hal and Ivy: study buddies, and Hal is about to have the most friends
    ('TEST 993', '00000000-0000-4000-8000-0000000003a6', '00000000-0000-4000-8000-0000000003a7', 'Hal', 'Ivy');

-- Hal's max_friends() friends
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT ('00000000-0000-4000-8000-0000000034' || lpad(n::text, 2, '0'))::uuid,
       'test-befriend-friend-' || n || '@ualberta.ca', '{"full_name": "Pal Test"}'
FROM generate_series(1, public.max_friends()) n;
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
SELECT NULL, '00000000-0000-4000-8000-0000000003a6', ('00000000-0000-4000-8000-0000000034' || lpad(n::text, 2, '0'))::uuid, 'Hal', 'Pal'
FROM generate_series(1, public.max_friends()) n;

CREATE FUNCTION pg_temp.act_as(p_user UUID)
RETURNS void
LANGUAGE sql
AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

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

-- The match between two people in a course, or their friend match when p_course is null
CREATE FUNCTION pg_temp.match_of(p_one UUID, p_two UUID, p_course TEXT)
RETURNS BIGINT
LANGUAGE sql
AS $$
    SELECT id FROM public.study_matches
    WHERE ((user_a = p_one AND user_b = p_two) OR (user_a = p_two AND user_b = p_one))
      AND course IS NOT DISTINCT FROM p_course;
$$;

SELECT set_config('test.ab', pg_temp.match_of('00000000-0000-4000-8000-0000000003a0', '00000000-0000-4000-8000-0000000003a1', 'TEST 993')::text, true);
SELECT set_config('test.ab_chat', (SELECT id::text FROM public.conversations WHERE match_id = current_setting('test.ab')::bigint), true);
SELECT set_config('test.ce', pg_temp.match_of('00000000-0000-4000-8000-0000000003a2', '00000000-0000-4000-8000-0000000003a3', 'TEST 993')::text, true);
SELECT set_config('test.ce_friend_chat', (
    SELECT id::text FROM public.conversations
    WHERE match_id = pg_temp.match_of('00000000-0000-4000-8000-0000000003a2', '00000000-0000-4000-8000-0000000003a3', NULL)
), true);
SELECT set_config('test.hi', pg_temp.match_of('00000000-0000-4000-8000-0000000003a6', '00000000-0000-4000-8000-0000000003a7', 'TEST 993')::text, true);

SET LOCAL ROLE authenticated;

-- ===== Asking, cancelling, both asking =====
DO $$
DECLARE
    a UUID := '00000000-0000-4000-8000-0000000003a0';
    b UUID := '00000000-0000-4000-8000-0000000003a1';
    c UUID := '00000000-0000-4000-8000-0000000003a2';
    ab BIGINT := current_setting('test.ab')::bigint;
    ab_chat BIGINT := current_setting('test.ab_chat')::bigint;
    r RECORD;
    err TEXT;
BEGIN
    PERFORM pg_temp.act_as(a);
    SELECT * INTO r FROM public.befriend_study_buddy(ab);
    IF r.status <> 'asked' OR r.conversation_id IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: the first ask should wait for Bea, got %', r;
    END IF;
    -- Asking again changes nothing
    SELECT * INTO r FROM public.befriend_study_buddy(ab);
    IF r.status <> 'asked' THEN
        RAISE EXCEPTION 'FAIL: asking twice should still wait, got %', r;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.my_study_friend_requests() q WHERE q.match_id = ab AND q.from_me) THEN
        RAISE EXCEPTION 'FAIL: Ada should see her own request';
    END IF;
    RAISE NOTICE 'ok: asking';

    PERFORM pg_temp.act_as(b);
    IF NOT EXISTS (SELECT 1 FROM public.my_study_friend_requests() q WHERE q.match_id = ab AND NOT q.from_me) THEN
        RAISE EXCEPTION 'FAIL: Bea should see Ada''s request';
    END IF;
    RAISE NOTICE 'ok: the other person sees the request';

    -- Someone outside the chat sees nothing and can't ask
    PERFORM pg_temp.act_as(c);
    IF EXISTS (SELECT 1 FROM public.my_study_friend_requests() q WHERE q.match_id = ab) THEN
        RAISE EXCEPTION 'FAIL: Cy should not see Ada and Bea''s request';
    END IF;
    err := pg_temp.error_of(format('SELECT public.befriend_study_buddy(%s)', ab));
    IF err IS NULL OR err NOT LIKE '%has ended%' THEN
        RAISE EXCEPTION 'FAIL: Cy asking in someone else''s chat should fail, got %', err;
    END IF;
    err := pg_temp.error_of('SELECT count(*) FROM public.study_friend_requests');
    IF err IS NULL THEN
        RAISE EXCEPTION 'FAIL: requests should only be read through the functions';
    END IF;
    RAISE NOTICE 'ok: private to the two people';

    -- Cancelling
    PERFORM pg_temp.act_as(a);
    PERFORM public.cancel_study_friend_request(ab);
    PERFORM pg_temp.act_as(b);
    IF EXISTS (SELECT 1 FROM public.my_study_friend_requests() q WHERE q.match_id = ab) THEN
        RAISE EXCEPTION 'FAIL: a cancelled request should be gone';
    END IF;
    RAISE NOTICE 'ok: cancelling';

    -- Bea asks now, then Ada: it becomes a friend chat, the same conversation
    SELECT * INTO r FROM public.befriend_study_buddy(ab);
    IF r.status <> 'asked' THEN
        RAISE EXCEPTION 'FAIL: Bea''s ask should wait for Ada, got %', r;
    END IF;
    PERFORM pg_temp.act_as(a);
    SELECT * INTO r FROM public.befriend_study_buddy(ab);
    IF r.status <> 'friends' OR r.conversation_id <> ab_chat THEN
        RAISE EXCEPTION 'FAIL: both asking should make this chat a friend chat, got %', r;
    END IF;
    IF EXISTS (SELECT 1 FROM public.my_study_friend_requests() q WHERE q.match_id = ab) THEN
        RAISE EXCEPTION 'FAIL: the requests should be cleared once they''re friends';
    END IF;
    -- Asking once more just says they're friends
    SELECT * INTO r FROM public.befriend_study_buddy(ab);
    IF r.status <> 'friends' OR r.conversation_id <> ab_chat THEN
        RAISE EXCEPTION 'FAIL: asking after becoming friends should say friends, got %', r;
    END IF;
    RAISE NOTICE 'ok: both asking makes them friends';
END;
$$;

RESET ROLE;

DO $$
DECLARE
    ab BIGINT := current_setting('test.ab')::bigint;
BEGIN
    IF (SELECT course FROM public.study_matches WHERE id = ab) IS NOT NULL
       OR (SELECT course FROM public.conversations WHERE match_id = ab) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: the match and its chat should have no course now';
    END IF;
    IF (SELECT ended_at FROM public.study_matches WHERE id = ab) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: the chat should stay open';
    END IF;
    IF (SELECT count(*) FROM public.conversation_members m JOIN public.conversations c ON c.id = m.conversation_id
        WHERE c.match_id = ab AND m.left_at IS NULL) <> 2 THEN
        RAISE EXCEPTION 'FAIL: both should still be in the chat';
    END IF;
    RAISE NOTICE 'ok: the same chat, now a friend chat';
END;
$$;

SET LOCAL ROLE authenticated;

-- ===== Already friends, ended chats, the friend limit =====
DO $$
DECLARE
    c UUID := '00000000-0000-4000-8000-0000000003a2';
    h UUID := '00000000-0000-4000-8000-0000000003a6';
    i UUID := '00000000-0000-4000-8000-0000000003a7';
    ce BIGINT := current_setting('test.ce')::bigint;
    hi BIGINT := current_setting('test.hi')::bigint;
    r RECORD;
    err TEXT;
BEGIN
    -- Cy and Eve are friends already: their friend chat opens, and no request is left behind
    PERFORM pg_temp.act_as(c);
    SELECT * INTO r FROM public.befriend_study_buddy(ce);
    IF r.status <> 'already' OR r.conversation_id <> current_setting('test.ce_friend_chat')::bigint THEN
        RAISE EXCEPTION 'FAIL: already friends should open the friend chat, got %', r;
    END IF;
    IF EXISTS (SELECT 1 FROM public.my_study_friend_requests() q WHERE q.match_id = ce) THEN
        RAISE EXCEPTION 'FAIL: no request should be saved when already friends';
    END IF;
    RAISE NOTICE 'ok: already friends';

    -- Hal has the most friends: Ivy can ask, but it can't go through
    PERFORM pg_temp.act_as(i);
    SELECT * INTO r FROM public.befriend_study_buddy(hi);
    IF r.status <> 'asked' THEN
        RAISE EXCEPTION 'FAIL: Ivy''s ask should wait for Hal, got %', r;
    END IF;
    PERFORM pg_temp.act_as(h);
    err := pg_temp.error_of(format('SELECT public.befriend_study_buddy(%s)', hi));
    IF err IS NULL OR err NOT LIKE 'You have % friends%' THEN
        RAISE EXCEPTION 'FAIL: Hal at the limit should be refused, got %', err;
    END IF;
    PERFORM pg_temp.act_as(i);
    err := pg_temp.error_of(format('SELECT public.befriend_study_buddy(%s)', hi));
    IF err IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: Ivy asking again should just wait, got %', err;
    END IF;
    RAISE NOTICE 'ok: the friend limit';

    -- An ended chat can't be turned into a friend chat, and its request isn't shown
    PERFORM public.end_study_match(hi);
    IF EXISTS (SELECT 1 FROM public.my_study_friend_requests() q WHERE q.match_id = hi) THEN
        RAISE EXCEPTION 'FAIL: an ended chat''s request should not show';
    END IF;
    err := pg_temp.error_of(format('SELECT public.befriend_study_buddy(%s)', hi));
    IF err IS NULL OR err NOT LIKE '%has ended%' THEN
        RAISE EXCEPTION 'FAIL: an ended chat should be refused, got %', err;
    END IF;
    RAISE NOTICE 'ok: ended chats';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
