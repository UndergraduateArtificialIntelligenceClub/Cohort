-- Tests for the Instagram, LinkedIn and email links in the study buddy profile popup:
-- supabase/migrations/20261208120000_profile_links.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_profile_links.sql`.
--
-- It adds three test users: A and B have an active match, A and C had one that ended. Everything is in one
-- transaction that is rolled back at the end, so nothing is kept. Run the whole file at once; running only part
-- of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-links-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-links-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000f2', 'test-links-c@ualberta.ca', '{"full_name": "Cy Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, ended_at) VALUES
    ('TEST 997', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f1', 'Ada', 'Bea', NULL),
    ('TEST 997', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f2', 'Ada', 'Cy', now());

SET LOCAL ROLE authenticated;

-- B writes a bio, then adds links (the bio must survive), as themselves
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f1","role":"authenticated"}';
SELECT public.save_bio('Bea here.');

DO $$
DECLARE
    saved jsonb := public.save_links('  @bea.studies ', ' bea-test-123 ', ' bea@example.com ');
BEGIN
    IF saved IS DISTINCT FROM '{"instagram": "bea.studies", "linkedin": "bea-test-123", "email": "bea@example.com"}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: save_links should trim and drop the @, got %', saved;
    END IF;
    RAISE NOTICE 'ok: save_links trims and drops the @';

    IF (SELECT bio FROM public.profiles) IS DISTINCT FROM 'Bea here.' THEN
        RAISE EXCEPTION 'FAIL: saving links changed the bio';
    END IF;
    RAISE NOTICE 'ok: saving links leaves the bio alone';

    PERFORM public.save_bio('Bea, second year.');
    IF (SELECT row(instagram, linkedin, contact_email) FROM public.profiles)
        IS DISTINCT FROM row('bea.studies'::text, 'bea-test-123'::text, 'bea@example.com'::text) THEN
        RAISE EXCEPTION 'FAIL: saving the bio changed the links';
    END IF;
    RAISE NOTICE 'ok: saving the bio leaves the links alone';
END;
$$;

-- C adds links too, so an ended match has something to hide
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f2","role":"authenticated"}';
SELECT public.save_links('cy', 'cy-test', 'cy@example.com');

-- Everything below runs as user A
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f0","role":"authenticated"}';

DO $$
DECLARE
    ab BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000f1');
    ac BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000f2');
    bad TEXT[][] := ARRAY[
        ['bad name', '', '', 'That doesn''t look like an Instagram username.'],
        [repeat('a', 31), '', '', 'That doesn''t look like an Instagram username.'],
        ['', 'ab', '', 'That doesn''t look like a LinkedIn profile.'],
        ['', 'linkedin.com/in/ada', '', 'That doesn''t look like a LinkedIn profile.'],
        ['', '', 'ada@ualberta', 'That doesn''t look like an email address.'],
        ['', '', 'ada @ualberta.ca', 'That doesn''t look like an email address.'],
        ['', '', repeat('a', 250) || '@b.ca', 'That doesn''t look like an email address.']
    ];
    msg TEXT;
BEGIN
    IF public.study_buddy_profile(ab) IS DISTINCT FROM
        '{"bio": "Bea, second year.", "instagram": "bea.studies", "linkedin": "bea-test-123", "email": "bea@example.com"}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: A should see B''s bio and links, got %', public.study_buddy_profile(ab);
    END IF;
    RAISE NOTICE 'ok: an active match sees the bio and links';

    IF public.study_buddy_profile(ac) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: A can still see C''s profile after the match ended';
    END IF;
    RAISE NOTICE 'ok: an ended match can''t see the links';

    IF public.study_buddy_profile(-1) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: a chat that isn''t mine returned a profile';
    END IF;
    RAISE NOTICE 'ok: someone else''s chat returns nothing';

    -- A has no row in profiles yet, so B sees all four empty
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f1","role":"authenticated"}', true);
    IF public.study_buddy_profile(ab) IS DISTINCT FROM
        '{"bio": "", "instagram": "", "linkedin": "", "email": ""}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: no profile should come back as empty strings, got %', public.study_buddy_profile(ab);
    END IF;
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f0","role":"authenticated"}', true);
    RAISE NOTICE 'ok: no links read as empty';

    FOR i IN 1 .. array_length(bad, 1) LOOP
        msg := NULL;
        BEGIN
            PERFORM public.save_links(bad[i][1], bad[i][2], bad[i][3]);
        EXCEPTION WHEN OTHERS THEN
            msg := SQLERRM;
        END;
        IF msg IS DISTINCT FROM bad[i][4] THEN
            RAISE EXCEPTION 'FAIL: save_links(%, %, %) should be refused with "%", got %',
                bad[i][1], bad[i][2], left(bad[i][3], 20), bad[i][4], coalesce(msg, 'no error');
        END IF;
    END LOOP;
    RAISE NOTICE 'ok: bad usernames, profiles and emails are refused';

    -- Clearing a link saves it as ''
    PERFORM public.save_links('ada', 'ada-test', 'ada@example.com');
    IF public.save_links('', '  ', NULL) IS DISTINCT FROM '{"instagram": "", "linkedin": "", "email": ""}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: clearing links should save them empty';
    END IF;
    RAISE NOTICE 'ok: links can be cleared';

    msg := NULL;
    BEGIN
        UPDATE public.profiles SET instagram = 'sneaky' WHERE user_id = '00000000-0000-4000-8000-0000000000f0';
    EXCEPTION WHEN insufficient_privilege THEN
        msg := 'refused';
    END;
    IF msg IS NULL THEN
        RAISE EXCEPTION 'FAIL: a user could update profiles directly';
    END IF;
    RAISE NOTICE 'ok: no direct writes';

    PERFORM public.end_study_match(ab);
    IF public.study_buddy_profile(ab) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: B''s links are still visible after unmatching';
    END IF;
    RAISE NOTICE 'ok: the links are hidden after unmatching';
END;
$$;

-- A bad value can't get in even past save_links()
RESET ROLE;

DO $$
DECLARE
    msg TEXT;
BEGIN
    BEGIN
        UPDATE public.profiles SET linkedin = 'https://evil.example/in/x'
        WHERE user_id = '00000000-0000-4000-8000-0000000000f1';
    EXCEPTION WHEN check_violation THEN
        msg := 'refused';
    END;
    IF msg IS NULL THEN
        RAISE EXCEPTION 'FAIL: profiles accepted a URL as a LinkedIn id';
    END IF;
    RAISE NOTICE 'ok: the table only holds handles';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
