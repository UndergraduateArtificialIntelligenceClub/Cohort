-- Tests for supabase/migrations/20261204120000_weight_range.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_weight_range.sql`.
--
-- It adds two test users, a test course ("ZZTEST 401") and dates in 2030, all inside one transaction that is
-- rolled back at the end, so nothing is kept. Run the whole file at once; running only part may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-0000000000f1', 'test-weight-1@ualberta.ca'),
    ('00000000-0000-4000-8000-0000000000f2', 'test-weight-2@ualberta.ca');
-- Both get notifications, so the week summary has someone to go to
INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth) VALUES
    ('https://push.example/test-weight-1', '00000000-0000-4000-8000-0000000000f1', 'k', 'a'),
    ('https://push.example/test-weight-2', '00000000-0000-4000-8000-0000000000f2', 'k', 'a');

-- Everything below is done the way the app (or anyone calling the API) does it: as a logged-in user
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f1","role":"authenticated"}', true);

DO $$
DECLARE
    me CONSTANT UUID := '00000000-0000-4000-8000-0000000000f1';
    w TEXT;
    n INT := 0;
BEGIN
    -- ---------- Weights that aren't a percent are refused, on insert and on update ----------
    FOREACH w IN ARRAY ARRAY['1e308', '-1e308', '-0.01', '100.01', 'NaN', 'Infinity', '-Infinity'] LOOP
        n := n + 1;
        BEGIN
            INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, weight)
            VALUES (me, 'ZZTEST 401', 'Bad ' || n, '2030-04-20', 'assignment', NULL, w::float8);
            RAISE EXCEPTION 'FAIL: a weight of % was saved', w;
        EXCEPTION WHEN check_violation THEN
            NULL;
        END;
    END LOOP;
    RAISE NOTICE 'ok: weights outside 0 to 100 are refused';

    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, weight)
    VALUES (me, 'ZZTEST 401', 'Fine', '2030-04-20', 'assignment', NULL, 10);
    BEGIN
        UPDATE public.deadlines SET weight = 1e308 WHERE user_id = me AND title = 'Fine';
        RAISE EXCEPTION 'FAIL: a weight could be changed to 1e308';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    RAISE NOTICE 'ok: a weight can''t be changed to one outside 0 to 100';

    -- ---------- Real weights still save: unknown, 0, a split weight, 100 ----------
    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, weight) VALUES
        (me, 'ZZTEST 401', 'Unknown', '2030-04-21', 'assignment', NULL, NULL),
        (me, 'ZZTEST 401', 'Zero', '2030-04-21', 'quiz', NULL, 0),
        (me, 'ZZTEST 401', 'Split', '2030-04-21', 'lab', NULL, 0.71),
        (me, 'ZZTEST 401', 'Everything', '2030-04-21', 'final', NULL, 100);
    RAISE NOTICE 'ok: null, 0, 0.71 and 100 save';

    -- The most anyone can now put in one week: 30 items at 100% each
    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, weight)
    SELECT me, 'ZZTEST 401', 'Max ' || i, DATE '2030-03-20', 'assignment', NULL, 100
    FROM generate_series(1, 30) AS i;
END;
$$;

-- The second user is an ordinary student with an assignment due this week
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f2","role":"authenticated"}', true);
INSERT INTO public.deadlines (user_id, course, title, date, time, category, source_text, weight)
VALUES ('00000000-0000-4000-8000-0000000000f2', 'ZZTEST 401', 'Assignment 3', '2030-03-13', '23:59', 'assignment', 's', 10);
RESET ROLE;

-- ---------- The Sunday sender still works for everyone ----------
-- 2030-03-10 is a Sunday. Before the check, one account's huge weights made this fail for every user from
-- 10 AM to 2 PM. With the largest weights now allowed it has to go through, and the ordinary student still
-- gets their week summary.
DO $$
DECLARE
    got JSONB;
BEGIN
    got := public.claim_due_notifications_json('2030-03-10 10:30 America/Edmonton');
    IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(got) x
        WHERE x->>'user_id' = '00000000-0000-4000-8000-0000000000f2' AND x->>'kind' = 'week'
    ) THEN
        RAISE EXCEPTION 'FAIL: the ordinary student got no week summary: %', got;
    END IF;
    RAISE NOTICE 'ok: the Sunday notifications go out with the largest weights allowed';
END;
$$;

ROLLBACK;

SELECT 'ALL TESTS PASSED' AS result;
