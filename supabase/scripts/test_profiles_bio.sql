-- Tests for bios on the Manage account page and in the study buddy profile popup:
-- supabase/migrations/20261201120000_profiles_bio.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_profiles_bio.sql`.
--
-- It adds three test users: A and B have an active match, A and C had one that ended. Everything is in one
-- transaction that is rolled back at the end, so nothing is kept. Run the whole file at once; running only part
-- of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000e0', 'test-bio-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000e1', 'test-bio-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000e2', 'test-bio-c@ualberta.ca', '{"full_name": "Cy Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, ended_at) VALUES
    ('TEST 998', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e1', 'Ada', 'Bea', NULL),
    ('TEST 998', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e2', 'Ada', 'Cy', now());

DO $$
BEGIN
    IF public.word_count('') <> 0 OR public.word_count(E'  \n ') <> 0 OR public.word_count(E' one  two\nthree ') <> 3 THEN
        RAISE EXCEPTION 'FAIL: word_count counts wrong';
    END IF;
    RAISE NOTICE 'ok: word_count';
END;
$$;

-- B and C write bios, as themselves
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000e1","role":"authenticated"}';
SELECT public.save_bio('  Second year, likes morning study sessions.  ');
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000e2","role":"authenticated"}';
SELECT public.save_bio('Cy here.');

-- Everything below runs as user A
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000e0","role":"authenticated"}';

DO $$
DECLARE
    ab BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000e1');
    ac BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000e2');
    msg TEXT;
BEGIN
    IF public.study_buddy_bio(ab) IS DISTINCT FROM 'Second year, likes morning study sessions.' THEN
        RAISE EXCEPTION 'FAIL: A should see B''s trimmed bio, got %', public.study_buddy_bio(ab);
    END IF;
    RAISE NOTICE 'ok: an active match sees the bio, trimmed';

    IF public.study_buddy_bio(ac) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: A can still see C''s bio after the match ended';
    END IF;
    RAISE NOTICE 'ok: an ended match can''t see the bio';

    IF (SELECT count(*) FROM public.profiles) <> 0 THEN
        RAISE EXCEPTION 'FAIL: A can read other people''s rows in profiles';
    END IF;
    RAISE NOTICE 'ok: the table only shows your own row';

    -- No bio yet reads as '' for B's side
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
    IF public.study_buddy_bio(ab) IS DISTINCT FROM '' THEN
        RAISE EXCEPTION 'FAIL: no bio should come back as an empty string';
    END IF;
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e0","role":"authenticated"}', true);
    RAISE NOTICE 'ok: no bio reads as empty';

    -- 200 words is fine, 201 isn't
    PERFORM public.save_bio(repeat('word ', 200));
    BEGIN
        PERFORM public.save_bio(repeat('word ', 201));
    EXCEPTION WHEN OTHERS THEN
        msg := SQLERRM;
    END;
    IF msg IS DISTINCT FROM 'Keep it to 200 words.' THEN
        RAISE EXCEPTION 'FAIL: 201 words was allowed (got %)', coalesce(msg, 'no error');
    END IF;
    RAISE NOTICE 'ok: 200 words is the most';

    -- Users can't write the table directly
    msg := NULL;
    BEGIN
        UPDATE public.profiles SET bio = 'sneaky' WHERE user_id = '00000000-0000-4000-8000-0000000000e1';
    EXCEPTION WHEN insufficient_privilege THEN
        msg := 'refused';
    END;
    IF msg IS NULL THEN
        RAISE EXCEPTION 'FAIL: a user could update profiles directly';
    END IF;
    RAISE NOTICE 'ok: no direct writes';

    -- Reporting B ends the match, so the bio is hidden afterwards
    PERFORM public.report_study_buddy(ab, 'Test report');
    IF public.study_buddy_bio(ab) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: B''s bio is still visible after reporting';
    END IF;
    RAISE NOTICE 'ok: the bio is hidden after reporting';
END;
$$;

-- Users can't read reports, so check this one as the admin
RESET ROLE;

DO $$
BEGIN
    IF (SELECT reported_bio FROM public.study_buddy_reports r
        JOIN public.study_matches m ON m.id = r.match_id
        WHERE m.user_b = '00000000-0000-4000-8000-0000000000e1') IS DISTINCT FROM
        'Second year, likes morning study sessions.' THEN
        RAISE EXCEPTION 'FAIL: the report didn''t save B''s bio';
    END IF;
    RAISE NOTICE 'ok: reports keep a copy of the bio';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
