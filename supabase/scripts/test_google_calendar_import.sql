-- Tests for Google Calendar import's tables: supabase/migrations/20261209120000_google_calendar_import.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_google_calendar_import.sql`.
--
-- It adds two test users, A and B, both connected. Everything is in one transaction that is rolled back at the
-- end, so nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-gcal-a@ualberta.ca'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-gcal-b@ualberta.ca');

INSERT INTO public.google_calendar_connections (user_id, google_email, refresh_token) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-gcal-a@ualberta.ca', 'secret-token-a'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-gcal-b@ualberta.ca', 'secret-token-b');

INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text) VALUES
    ('00000000-0000-4000-8000-0000000000d0', '00000000-0000-4000-8000-0000000000f0', NULL, 'Dentist', '2026-12-10', 'personal', NULL),
    ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000f0', NULL, 'Flight', '2026-12-19', 'personal', NULL);

INSERT INTO public.google_calendar_links (user_id, calendar_id, event_id, deadline_id, synced) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-gcal-a@ualberta.ca', 'dentist', '00000000-0000-4000-8000-0000000000d0', '["Dentist", "2026-12-10", null]'),
    ('00000000-0000-4000-8000-0000000000f0', 'test-gcal-a@ualberta.ca', 'flight', '00000000-0000-4000-8000-0000000000d1', '["Flight", "2026-12-19", null]');

-- ===== What the backend (service role) can do =====
SET LOCAL ROLE service_role;

DO $$
BEGIN
    IF (SELECT count(*) FROM public.claim_google_calendar_sync('00000000-0000-4000-8000-0000000000f0')) <> 1 THEN
        RAISE EXCEPTION 'FAIL: the first sync should get the connection';
    END IF;
    IF (SELECT count(*) FROM public.claim_google_calendar_sync('00000000-0000-4000-8000-0000000000f0')) <> 0 THEN
        RAISE EXCEPTION 'FAIL: a second sync started while one runs';
    END IF;
    RAISE NOTICE 'ok: one sync at a time';

    UPDATE public.google_calendar_connections SET syncing_since = now() - interval '11 minutes'
    WHERE user_id = '00000000-0000-4000-8000-0000000000f0';
    IF (SELECT count(*) FROM public.claim_google_calendar_sync('00000000-0000-4000-8000-0000000000f0')) <> 1 THEN
        RAISE EXCEPTION 'FAIL: a sync that crashed should be retried after ten minutes';
    END IF;
    RAISE NOTICE 'ok: a crashed sync is retried';

    UPDATE public.google_calendar_connections SET needs_reconnect = TRUE, syncing_since = NULL
    WHERE user_id = '00000000-0000-4000-8000-0000000000f1';
    IF (SELECT count(*) FROM public.claim_google_calendar_sync('00000000-0000-4000-8000-0000000000f1')) <> 0 THEN
        RAISE EXCEPTION 'FAIL: a connection Google stopped accepting should not sync';
    END IF;
    RAISE NOTICE 'ok: no sync until they connect again';
END $$;

-- ===== What the app (a logged-in student) can do =====
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f0","role":"authenticated"}';

DO $$
DECLARE
    status RECORD;
    rows_seen INT;
BEGIN
    SELECT * INTO status FROM public.google_calendar_status();
    IF status.google_email IS DISTINCT FROM 'test-gcal-a@ualberta.ca' OR status.needs_reconnect THEN
        RAISE EXCEPTION 'FAIL: status should show my own connection, got %', status;
    END IF;
    IF (SELECT count(*) FROM public.google_calendar_status()) <> 1 THEN
        RAISE EXCEPTION 'FAIL: status should only show my own connection';
    END IF;
    RAISE NOTICE 'ok: status shows my connection, without the token';

    BEGIN
        SELECT count(*) INTO rows_seen FROM public.google_calendar_connections;
        RAISE EXCEPTION 'FAIL: the app can read refresh tokens (% rows)', rows_seen;
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: the app can''t read the connections table';
    END;

    BEGIN
        SELECT count(*) INTO rows_seen FROM public.google_calendar_links;
        RAISE EXCEPTION 'FAIL: the app can read the links table (% rows)', rows_seen;
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: the app can''t read the links table';
    END;

    BEGIN
        PERFORM public.claim_google_calendar_sync('00000000-0000-4000-8000-0000000000f0');
        RAISE EXCEPTION 'FAIL: the app can call the backend''s claim';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: only the backend can claim a sync';
    END;
END $$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f1","role":"authenticated"}';
DO $$
BEGIN
    IF NOT (SELECT needs_reconnect FROM public.google_calendar_status()) THEN
        RAISE EXCEPTION 'FAIL: B should be asked to connect again';
    END IF;
    RAISE NOTICE 'ok: status says when to connect again';
END $$;

-- ===== Deleting =====
RESET ROLE;

DO $$
BEGIN
    DELETE FROM public.deadlines WHERE id = '00000000-0000-4000-8000-0000000000d0';
    IF (SELECT deadline_id FROM public.google_calendar_links WHERE event_id = 'dentist') IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.google_calendar_links WHERE event_id = 'dentist') THEN
        RAISE EXCEPTION 'FAIL: deleting a date should keep its link, emptied, so it isn''t brought back';
    END IF;
    RAISE NOTICE 'ok: a date deleted in Cohort keeps an empty link';

    BEGIN
        INSERT INTO public.google_calendar_links (user_id, calendar_id, event_id, deadline_id, synced) VALUES
            ('00000000-0000-4000-8000-0000000000f0', 'other', 'flight2', '00000000-0000-4000-8000-0000000000d1', '[]');
        RAISE EXCEPTION 'FAIL: one date was linked to two events';
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'ok: a date links to one event at most';
    END;

    DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-0000000000f0';
    IF EXISTS (SELECT 1 FROM public.google_calendar_connections WHERE user_id = '00000000-0000-4000-8000-0000000000f0')
       OR EXISTS (SELECT 1 FROM public.google_calendar_links WHERE user_id = '00000000-0000-4000-8000-0000000000f0') THEN
        RAISE EXCEPTION 'FAIL: deleting the account should delete the token and links';
    END IF;
    RAISE NOTICE 'ok: deleting the account deletes the token and links';
END $$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
