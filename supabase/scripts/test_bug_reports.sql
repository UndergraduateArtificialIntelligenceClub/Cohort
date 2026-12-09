-- Tests for bug reports: supabase/migrations/20261225100000_bug_reports.sql and
-- 20261228110000_review_own_bug_reports.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_bug_reports.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

-- Ada reports bugs, Ben is someone else, Tess is on the team
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000004a0', 'test-bugs-ada@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000004a1', 'test-bugs-ben@ualberta.ca', '{"full_name": "Ben Test"}'),
    ('00000000-0000-4000-8000-0000000004a2', 'test-bugs-tess@ualberta.ca', '{"full_name": "Tess Test"}');
INSERT INTO public.metrics_admins (user_id) VALUES ('00000000-0000-4000-8000-0000000004a2');

CREATE TEMP TABLE ids (name TEXT PRIMARY KEY, id BIGINT);
GRANT ALL ON ids TO authenticated;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    i INT;
BEGIN
    -- Ada sends two
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a0', 'role', 'authenticated')::text, true);
    INSERT INTO ids VALUES ('big', public.report_bug('The calendar lost all my deadlines after I logged in again', '/calendar', 'Safari on iPhone'));
    INSERT INTO ids VALUES ('dupe', public.report_bug('Same thing again, deadlines gone', '/calendar', NULL));

    BEGIN
        PERFORM public.report_bug('short');
        RAISE EXCEPTION 'FAIL: a too-short report was taken';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- 5 a day
    FOR i IN 1..3 LOOP
        PERFORM public.report_bug('Another real problem number ' || i);
    END LOOP;
    BEGIN
        PERFORM public.report_bug('One more problem past the limit');
        RAISE EXCEPTION 'FAIL: a sixth report in a day was taken';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- Ada can't review, even her own
    BEGIN
        PERFORM public.review_bug_report((SELECT id FROM ids WHERE name = 'big'), 1000);
        RAISE EXCEPTION 'FAIL: someone not on the team reviewed a report';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM * FROM public.admin_bug_reports();
        RAISE EXCEPTION 'FAIL: someone not on the team listed reports';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: reports are taken, 5 a day, and only the team reviews them';

    -- Ben sees none of Ada's
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a1', 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM public.bug_reports) THEN
        RAISE EXCEPTION 'FAIL: someone read another person''s bug reports';
    END IF;

    -- Tess pays the big one and closes the duplicate
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a2', 'role', 'authenticated')::text, true);
    IF (SELECT count(*) FROM public.admin_bug_reports()) <> 5 THEN
        RAISE EXCEPTION 'FAIL: the team sees % open reports, not 5', (SELECT count(*) FROM public.admin_bug_reports());
    END IF;
    IF (SELECT sender_reports FROM public.admin_bug_reports() WHERE id = (SELECT id FROM ids WHERE name = 'big')) <> 5 THEN
        RAISE EXCEPTION 'FAIL: the sender''s report count is wrong';
    END IF;
    BEGIN
        PERFORM public.review_bug_report((SELECT id FROM ids WHERE name = 'big'), 1001);
        RAISE EXCEPTION 'FAIL: more than 1000 coins were paid';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    PERFORM public.review_bug_report((SELECT id FROM ids WHERE name = 'big'), 300, 'Found it, fixed. Thank you!');
    PERFORM public.review_bug_report((SELECT id FROM ids WHERE name = 'dupe'), 0, 'Same as your first one');
    BEGIN
        PERFORM public.review_bug_report((SELECT id FROM ids WHERE name = 'big'), 300);
        RAISE EXCEPTION 'FAIL: a report was paid twice';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    IF (SELECT count(*) FROM public.admin_bug_reports(true)) <> 2 THEN
        RAISE EXCEPTION 'FAIL: the reviewed list is wrong';
    END IF;

    -- Tess can review her own, and the list says it's hers (20261228110000_review_own_bug_reports.sql), without
    -- saying anything about Ada's
    INSERT INTO ids VALUES ('own', public.report_bug('A bug the team member found herself'));
    IF NOT (SELECT mine FROM public.admin_bug_reports() WHERE id = (SELECT id FROM ids WHERE name = 'own'))
       OR (SELECT bool_or(mine) FROM public.admin_bug_reports() WHERE id <> (SELECT id FROM ids WHERE name = 'own')) THEN
        RAISE EXCEPTION 'FAIL: the team list marks the wrong reports as mine';
    END IF;
    PERFORM public.review_bug_report((SELECT id FROM ids WHERE name = 'own'), 50, 'Fixed');
    IF (SELECT coalesce(sum(amount), 0) FROM public.coin_ledger WHERE reason = 'bug_report' AND user_id = auth.uid()) <> 50 THEN
        RAISE EXCEPTION 'FAIL: a team member couldn''t review her own report';
    END IF;

    -- Ada sees what the team said, and got 300 coins once
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a0', 'role', 'authenticated')::text, true);
    IF (SELECT status || ':' || coins || ':' || note FROM public.bug_reports WHERE id = (SELECT id FROM ids WHERE name = 'big'))
       <> 'paid:300:Found it, fixed. Thank you!' THEN
        RAISE EXCEPTION 'FAIL: the reporter doesn''t see the payment and note';
    END IF;
    IF (SELECT status FROM public.bug_reports WHERE id = (SELECT id FROM ids WHERE name = 'dupe')) <> 'closed' THEN
        RAISE EXCEPTION 'FAIL: the duplicate wasn''t closed';
    END IF;
    IF (SELECT coalesce(sum(amount), 0) FROM public.coin_ledger WHERE reason = 'bug_report') <> 300 THEN
        RAISE EXCEPTION 'FAIL: % coins paid for bug reports, not 300',
            (SELECT coalesce(sum(amount), 0) FROM public.coin_ledger WHERE reason = 'bug_report');
    END IF;

    -- Nobody can write the table directly
    BEGIN
        UPDATE public.bug_reports SET status = 'open', coins = NULL;
        RAISE EXCEPTION 'FAIL: a reporter changed their report directly';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    RAISE NOTICE 'ok: the team pays or closes each report once, their own too, and the reporter sees it';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
