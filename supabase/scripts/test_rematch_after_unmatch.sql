-- Tests for pairing again a day after an unmatch: supabase/migrations/20261203120000_rematch_after_unmatch.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_rematch_after_unmatch.sql`.
--
-- A and B are the only two people in a made-up course. They match, A unmatches, and they each keep pressing
-- "Find a buddy" while the test moves the time the chat ended further back. Then A blocks B. Everything is in
-- one transaction that is rolled back at the end, so nothing is kept. Run the whole file at once; running only
-- part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000c0', 'test-rematch-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000c1', 'test-rematch-b@ualberta.ca', '{"full_name": "Bea Test"}');

-- Both are in TEST 994, with a deadline far in the future
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text) VALUES
    ('00000000-0000-4000-8000-0000000000c0', 'TEST 994', 'Lab 1', '2030-03-11', 'lab', 's'),
    ('00000000-0000-4000-8000-0000000000c1', 'TEST 994', 'Lab 1', '2030-03-11', 'lab', 's');

-- "Find a buddy" pressed by A or by B, the way the app does it. Only lives until the ROLLBACK.
-- Returns the new match's id, or null if they're now waiting.
CREATE FUNCTION pg_temp.find_as(who TEXT) RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    uid CONSTANT TEXT := CASE who
        WHEN 'A' THEN '00000000-0000-4000-8000-0000000000c0'
        ELSE '00000000-0000-4000-8000-0000000000c1'
    END;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    RETURN (public.find_study_buddy('TEST 994')).id;
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    first_match BIGINT;
BEGIN
    IF pg_temp.find_as('B') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: B should be waiting, nobody else is in the course yet';
    END IF;
    first_match := pg_temp.find_as('A');
    IF first_match IS NULL THEN
        RAISE EXCEPTION 'FAIL: A should be paired with B, who was waiting';
    END IF;

    -- Both press "Find another" while they're still chatting
    IF pg_temp.find_as('B') IS NOT NULL OR pg_temp.find_as('A') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: A and B got a second chat in a course where they''re already matched';
    END IF;
    RAISE NOTICE 'ok: no second chat with someone you''re already matched with';

    -- A unmatches (find_as left A as the logged in user) and searches again straight away
    PERFORM public.end_study_match(first_match);
    IF pg_temp.find_as('A') IS NOT NULL OR pg_temp.find_as('B') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: A and B were paired again right after unmatching';
    END IF;
    RAISE NOTICE 'ok: not paired again right after an unmatch';
END;
$$;

-- 23 hours after the unmatch: still too soon
RESET ROLE;
UPDATE public.study_matches SET ended_at = now() - INTERVAL '23 hours' WHERE course = 'TEST 994';
SET LOCAL ROLE authenticated;

DO $$
BEGIN
    IF pg_temp.find_as('A') IS NOT NULL OR pg_temp.find_as('B') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: A and B were paired again 23 hours after unmatching';
    END IF;
    RAISE NOTICE 'ok: not paired again 23 hours later';
END;
$$;

-- 25 hours after: they can be paired again, in a new chat
RESET ROLE;
UPDATE public.study_matches SET ended_at = now() - INTERVAL '25 hours' WHERE course = 'TEST 994';
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    old_match CONSTANT BIGINT := (SELECT id FROM public.study_matches WHERE course = 'TEST 994');
    new_match BIGINT;
BEGIN
    new_match := pg_temp.find_as('A');
    IF new_match IS NULL THEN
        RAISE EXCEPTION 'FAIL: A and B should be paired again a day after unmatching';
    END IF;
    IF new_match = old_match THEN
        RAISE EXCEPTION 'FAIL: pairing again should start a new chat, not reopen the old one';
    END IF;
    IF (SELECT ended_at FROM public.study_matches WHERE id = old_match) IS NULL THEN
        RAISE EXCEPTION 'FAIL: the old chat should stay closed';
    END IF;
    RAISE NOTICE 'ok: paired again a day later, in a new chat';

    -- A blocks B. A block has no time limit.
    PERFORM public.block_study_buddy(new_match);
END;
$$;

-- Even with both chats ended days ago, a blocked pair is never matched
RESET ROLE;
UPDATE public.study_matches SET ended_at = now() - INTERVAL '3 days' WHERE course = 'TEST 994';
SET LOCAL ROLE authenticated;

DO $$
BEGIN
    IF pg_temp.find_as('B') IS NOT NULL OR pg_temp.find_as('A') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: A and B were paired after A blocked B';
    END IF;
    RAISE NOTICE 'ok: a block still means never, however long ago the chat ended';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
