-- Tests for pinned chats: supabase/migrations/20261214100000_chat_pins.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_pins.sql`.
--
-- It adds three test users (Ada, Bea, Cy). Everything is in one transaction that is rolled back at the end, so
-- nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000002a0', 'test-pin-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000002a1', 'test-pin-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000002a2', 'test-pin-c@ualberta.ca', '{"full_name": "Cy Test"}');

-- Ada and Bea are study buddies; Bea and Cy are friends (no course)
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name) VALUES
    ('TEST 994', '00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002a1', 'Ada', 'Bea'),
    (NULL, '00000000-0000-4000-8000-0000000002a1', '00000000-0000-4000-8000-0000000002a2', 'Bea', 'Cy');

SELECT set_config('test.ab_chat', (
    SELECT c.id::text FROM public.conversations c JOIN public.study_matches m ON m.id = c.match_id
    WHERE m.user_a = '00000000-0000-4000-8000-0000000002a0'
), true);
SELECT set_config('test.bc_chat', (
    SELECT c.id::text FROM public.conversations c JOIN public.study_matches m ON m.id = c.match_id
    WHERE m.user_b = '00000000-0000-4000-8000-0000000002a2'
), true);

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

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a UUID := '00000000-0000-4000-8000-0000000002a0';
    b UUID := '00000000-0000-4000-8000-0000000002a1';
    ab BIGINT := current_setting('test.ab_chat')::bigint;
    bc BIGINT := current_setting('test.bc_chat')::bigint;
    err TEXT;
BEGIN
    -- Pinning a chat I'm in, twice, keeps one pin
    PERFORM pg_temp.act_as(a);
    PERFORM public.pin_study_conversation(ab, true);
    PERFORM public.pin_study_conversation(ab, true);
    IF (SELECT count(*) FROM public.study_chat_pins) <> 1 THEN
        RAISE EXCEPTION 'FAIL: Ada should see her one pin';
    END IF;
    RAISE NOTICE 'ok: pinning a chat';

    -- A chat I'm not in can't be pinned
    err := pg_temp.error_of(format('SELECT public.pin_study_conversation(%s, true)', bc));
    IF err IS NULL OR err NOT LIKE '%no longer available%' THEN
        RAISE EXCEPTION 'FAIL: pinning someone else''s chat should fail, got %', err;
    END IF;
    RAISE NOTICE 'ok: only my own chats';

    -- Pins can't be written directly, only through the function
    err := pg_temp.error_of(format('INSERT INTO public.study_chat_pins (user_id, conversation_id) VALUES (%L, %s)', a, bc));
    IF err IS NULL THEN
        RAISE EXCEPTION 'FAIL: a direct insert should be refused';
    END IF;
    RAISE NOTICE 'ok: no direct writes';

    -- Bea is in the same chat but can't see Ada's pin
    PERFORM pg_temp.act_as(b);
    IF EXISTS (SELECT 1 FROM public.study_chat_pins) THEN
        RAISE EXCEPTION 'FAIL: Bea should not see Ada''s pin';
    END IF;
    PERFORM public.pin_study_conversation(bc, true);
    IF (SELECT count(*) FROM public.study_chat_pins) <> 1 THEN
        RAISE EXCEPTION 'FAIL: Bea should see only her own pin';
    END IF;
    RAISE NOTICE 'ok: pins are private';

    -- Unpinning
    PERFORM pg_temp.act_as(a);
    PERFORM public.pin_study_conversation(ab, false);
    IF EXISTS (SELECT 1 FROM public.study_chat_pins) THEN
        RAISE EXCEPTION 'FAIL: Ada''s pin should be gone';
    END IF;
    RAISE NOTICE 'ok: unpinning';
END;
$$;

RESET ROLE;

-- Deleting an account deletes its pins
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-0000000002a1';
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.study_chat_pins WHERE user_id = '00000000-0000-4000-8000-0000000002a1') THEN
        RAISE EXCEPTION 'FAIL: a deleted account''s pins are still there';
    END IF;
    RAISE NOTICE 'ok: deleting an account deletes its pins';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
