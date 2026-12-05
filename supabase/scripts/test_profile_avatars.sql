-- Tests for profile pictures: supabase/migrations/20261205120000_profile_avatars.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_profile_avatars.sql`.
--
-- It adds three test users: A and B have an active match, A and C had one that ended. Everything is in one
-- transaction that is rolled back at the end, so nothing is kept. Run the whole file at once; running only part
-- of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-avatar-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-avatar-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000f2', 'test-avatar-c@ualberta.ca', '{"full_name": "Cy Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, ended_at) VALUES
    ('TEST 997', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f1', 'Ada', 'Bea', NULL),
    ('TEST 997', '00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000f2', 'Ada', 'Cy', now());

-- B picks a photo and C an emoji, as themselves
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f1","role":"authenticated"}';
SELECT public.save_avatar(NULL, NULL, 'data:image/webp;base64,UklGRg==');
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f2","role":"authenticated"}';
SELECT public.save_avatar('🦊', 3, NULL);

-- Everything below runs as user A
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f0","role":"authenticated"}';

DO $$
DECLARE
    ab BIGINT := (SELECT id FROM public.study_matches WHERE user_b = '00000000-0000-4000-8000-0000000000f1');
    msg TEXT;
BEGIN
    IF (SELECT photo FROM public.study_buddy_avatars() WHERE match_id = ab) IS DISTINCT FROM 'data:image/webp;base64,UklGRg==' THEN
        RAISE EXCEPTION 'FAIL: A should see B''s photo';
    END IF;
    RAISE NOTICE 'ok: an active match sees the photo';

    IF (SELECT count(*) FROM public.study_buddy_avatars()) <> 1 THEN
        RAISE EXCEPTION 'FAIL: A should only see B, not C whose match ended';
    END IF;
    RAISE NOTICE 'ok: an ended match can''t see the picture';

    IF (SELECT count(*) FROM public.profiles) <> 0 THEN
        RAISE EXCEPTION 'FAIL: A can read other people''s rows in profiles';
    END IF;
    RAISE NOTICE 'ok: the table only shows your own row';

    -- A letter on a color, then an emoji, each replacing the last
    PERFORM public.save_avatar(NULL, 11, NULL);
    IF (SELECT row(avatar_emoji, avatar_color, avatar_photo)::text FROM public.profiles) <> '(,11,)' THEN
        RAISE EXCEPTION 'FAIL: a colored letter saved wrong';
    END IF;
    PERFORM public.save_avatar(' 🐸 ', NULL, '');
    IF (SELECT row(avatar_emoji, avatar_color, avatar_photo)::text FROM public.profiles) <> '(🐸,,)' THEN
        RAISE EXCEPTION 'FAIL: an emoji should be trimmed and replace the color, got %',
            (SELECT row(avatar_emoji, avatar_color, avatar_photo)::text FROM public.profiles);
    END IF;
    RAISE NOTICE 'ok: each save replaces the whole picture';

    -- Saving a picture leaves the bio alone
    PERFORM public.save_bio('Hi.');
    PERFORM public.save_avatar('🌻', 0, NULL);
    IF (SELECT bio FROM public.profiles) <> 'Hi.' THEN
        RAISE EXCEPTION 'FAIL: saving a picture changed the bio';
    END IF;
    RAISE NOTICE 'ok: the bio is kept';

    msg := NULL;
    BEGIN PERFORM public.save_avatar('🐸', NULL, 'data:image/jpeg;base64,AAAA'); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    IF msg IS DISTINCT FROM 'Pick a photo or an emoji, not both.' THEN RAISE EXCEPTION 'FAIL: photo and emoji both saved (%)', msg; END IF;

    msg := NULL;
    BEGIN PERFORM public.save_avatar(NULL, 12, NULL); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    IF msg IS DISTINCT FROM 'That color isn''t one of the choices.' THEN RAISE EXCEPTION 'FAIL: color 12 saved (%)', msg; END IF;

    msg := NULL;
    BEGIN PERFORM public.save_avatar('lol', NULL, NULL); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    IF msg IS DISTINCT FROM 'Pick one emoji.' THEN RAISE EXCEPTION 'FAIL: letters saved as an emoji (%)', msg; END IF;

    -- Not letters, not a symbol that isn't in the picker, not two emoji
    msg := NULL;
    BEGIN PERFORM public.save_avatar('卐', NULL, NULL); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    IF msg IS DISTINCT FROM 'Pick one emoji.' THEN RAISE EXCEPTION 'FAIL: a symbol outside the picker saved (%)', msg; END IF;

    msg := NULL;
    BEGIN PERFORM public.save_avatar('🐸🐸', NULL, NULL); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    IF msg IS DISTINCT FROM 'Pick one emoji.' THEN RAISE EXCEPTION 'FAIL: two emoji saved (%)', msg; END IF;

    -- Every emoji in the picker is accepted (✏️ carries an invisible variation selector, the likeliest to differ)
    PERFORM public.save_avatar('✏️', NULL, NULL);

    msg := NULL;
    BEGIN PERFORM public.save_avatar(NULL, NULL, 'data:image/svg+xml;base64,PHN2Zz4='); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    IF msg NOT LIKE 'That file isn''t a photo%' THEN RAISE EXCEPTION 'FAIL: an SVG saved (%)', msg; END IF;

    msg := NULL;
    BEGIN PERFORM public.save_avatar(NULL, NULL, 'https://example.com/me.jpg'); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    IF msg NOT LIKE 'That file isn''t a photo%' THEN RAISE EXCEPTION 'FAIL: a link saved as a photo (%)', msg; END IF;

    msg := NULL;
    BEGIN PERFORM public.save_avatar(NULL, NULL, 'data:image/jpeg;base64,' || repeat('A', 200000)); EXCEPTION WHEN OTHERS THEN msg := SQLERRM; END;
    IF msg IS DISTINCT FROM 'That photo is too big. Try another.' THEN RAISE EXCEPTION 'FAIL: a huge photo saved (%)', msg; END IF;
    RAISE NOTICE 'ok: bad pictures are refused with a readable message';

    -- Reporting B keeps a copy of B's photo
    PERFORM public.report_study_buddy(ab, 'Test report');
END;
$$;

RESET ROLE;

DO $$
BEGIN
    IF (SELECT reported_photo FROM public.study_buddy_reports WHERE reported_user = '00000000-0000-4000-8000-0000000000f1')
        IS DISTINCT FROM 'data:image/webp;base64,UklGRg==' THEN
        RAISE EXCEPTION 'FAIL: the report should keep B''s photo';
    END IF;
    RAISE NOTICE 'ok: a report keeps the photo';

    -- Deleting the account deletes the picture with it (#85)
    DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-0000000000f2';
    IF EXISTS (SELECT 1 FROM public.profiles WHERE user_id = '00000000-0000-4000-8000-0000000000f2') THEN
        RAISE EXCEPTION 'FAIL: the picture outlived the account';
    END IF;
    RAISE NOTICE 'ok: deleted with the account';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
