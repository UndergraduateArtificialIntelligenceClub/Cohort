-- Tests for supabase/migrations/20261204100000_review_fixes.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_review_fixes.sql`.
--
-- It adds test users, a test course ("ZZTEST 301") and dates in 2030, all inside one transaction that is rolled
-- back at the end, so nothing is kept. Run the whole file at once; running only part may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email)
SELECT ('00000000-0000-4000-8000-0000000000b' || n)::uuid, 'test-review-' || n || '@ualberta.ca'
FROM generate_series(0, 7) AS n;

CREATE FUNCTION pg_temp.uid(n INT) RETURNS UUID LANGUAGE sql AS
$$ SELECT ('00000000-0000-4000-8000-0000000000b' || n)::uuid $$;
CREATE FUNCTION pg_temp.act_as(n INT) RETURNS void LANGUAGE sql AS
$$ SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.move(n INT, p_title TEXT, p_date DATE) RETURNS void LANGUAGE sql AS
$$ UPDATE public.deadlines SET date = p_date WHERE user_id = pg_temp.uid(n) AND title = p_title $$;
CREATE FUNCTION pg_temp.movers(n INT) RETURNS TEXT LANGUAGE sql AS $$
    SELECT coalesce(string_agg(s.to_date || ' x' || s.movers, ', '), 'nothing') FROM public.date_suggestions_for(pg_temp.uid(n)) s
$$;
CREATE FUNCTION pg_temp.expect(what TEXT, got TEXT, want TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL: %: got "%", expected "%"', what, got, want; END IF;
END;
$$;

DO $$
DECLARE
    lib CONSTANT UUID := '00000000-0000-4000-8000-00000000b300';
    n INT;
    got TEXT;
    stamp TIMESTAMPTZ;
BEGIN
    -- ---------- Exam poll: 5 people, not 5 answers ----------
    -- User 0 answers about five exams in one week, user 1 about one. That's 6 answers from 2 people.
    INSERT INTO public.cooked_votes (user_id, course, category, exam_date, kind, answer)
    SELECT pg_temp.uid(0), 'ZZTEST 30' || e, 'midterm', DATE '2030-03-11', 'cooked', 5 FROM generate_series(1, 5) AS e;
    INSERT INTO public.cooked_votes (user_id, course, category, exam_date, kind, answer)
    VALUES (pg_temp.uid(1), 'ZZTEST 399', 'midterm', '2030-03-12', 'cooked', 1);
    PERFORM pg_temp.expect('6 answers from 2 people',
        public.exam_poll_results('cooked', 'ZZTEST 301', 'midterm', '2030-03-11')->>'scope', 'none');
    INSERT INTO public.cooked_votes (user_id, course, category, exam_date, kind, answer)
    SELECT pg_temp.uid(u), 'ZZTEST 399', 'midterm', DATE '2030-03-12', 'cooked', 3 FROM generate_series(2, 4) AS u;
    PERFORM pg_temp.expect('answers from 5 people',
        public.exam_poll_results('cooked', 'ZZTEST 301', 'midterm', '2030-03-11')->>'scope', 'campus');
    RAISE NOTICE 'ok: the campus results need 5 people';

    -- ---------- "How cooked are you?" only for exams you sit ----------
    INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
    VALUES ('https://push.example.com/test-review', pg_temp.uid(1), 'k', 'a');
    -- Only courses in cooked_poll_courses are asked about (20261210100000_cooked_poll_courses.sql)
    INSERT INTO public.cooked_poll_courses (course) VALUES ('ZZTEST 301') ON CONFLICT DO NOTHING;
    INSERT INTO public.deadlines (user_id, course, title, date, time, category, source_text) VALUES
        (pg_temp.uid(1), 'ZZTEST 301', 'Final Exam', '2030-04-18', NULL, 'final', 's'),
        (pg_temp.uid(1), 'ZZTEST 301', 'Final Project', '2030-04-18', NULL, 'final', 's'),
        (pg_temp.uid(1), 'ZZTEST 301', 'Final reflection', '2030-04-18', NULL, 'final', 's'),
        (pg_temp.uid(1), 'ZZTEST 301', 'Take-home final', '2030-04-18', '23:59', 'final', 's'),
        (pg_temp.uid(1), 'ZZTEST 301', 'Midterm', '2030-04-18', '10:00', 'midterm', 's');
    SELECT string_agg(title, ', ' ORDER BY title) INTO got
    FROM public.pending_cooked_asks('2030-04-18 17:00 America/Edmonton') WHERE user_id = pg_temp.uid(1);
    PERFORM pg_temp.expect('who is asked how it went', got, 'Final Exam, Midterm');
    DELETE FROM public.deadlines WHERE user_id = pg_temp.uid(1);
    RAISE NOTICE 'ok: a final project or a take-home due at midnight isn''t asked about';

    -- ---------- The library: last term's entry doesn't own the course ----------
    INSERT INTO public.shared_syllabi (id, course, instructor, uploaded_by, deadlines) VALUES
        ('00000000-0000-4000-8000-00000000b301', 'ZZTEST 302', 'Dr. Old Term', pg_temp.uid(0),
         '[{"title": "Final", "date": "2020-12-18", "category": "final"}]'::jsonb);
    PERFORM pg_temp.act_as(1);
    PERFORM pg_temp.expect('sharing over a dead entry',
        public.share_syllabus('ZZTEST 302', 'Old Term', '[{"title": "Lab 1", "date": "2030-01-20", "category": "lab"}]'::jsonb), 'shared');
    PERFORM pg_temp.expect('who owns ZZTEST 302 now',
        (SELECT string_agg(uploaded_by::text, ',') FROM public.shared_syllabi WHERE course = 'ZZTEST 302'), pg_temp.uid(1)::text);
    -- A live entry still wins: the next uploader counts as using it
    PERFORM pg_temp.act_as(2);
    PERFORM pg_temp.expect('sharing over a live entry',
        public.share_syllabus('ZZTEST 302', 'Old Term', '[{"title": "Lab 1", "date": "2030-01-21", "category": "lab"}]'::jsonb), 'used');
    IF has_column_privilege('authenticated', 'public.shared_syllabi', 'course', 'UPDATE') THEN
        RAISE EXCEPTION 'FAIL: an entry''s course can still be changed after sharing';
    END IF;
    RAISE NOTICE 'ok: a past entry is replaced, a live one is used';

    -- ---------- Date changes ----------
    INSERT INTO public.shared_syllabi (id, course, instructor, uploaded_by, deadlines) VALUES
        (lib, 'ZZTEST 301', 'Test Prof', pg_temp.uid(0), '[{"title": "Assignment 3", "date": "2030-03-12", "category": "assignment"}]'::jsonb);
    FOR n IN 1..7 LOOP
        INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
        VALUES (pg_temp.uid(n), 'ZZTEST 301', 'Assignment 3', '2030-03-12', 'assignment', 's');
        PERFORM pg_temp.act_as(n);
        PERFORM public.use_shared_syllabus(lib);
        PERFORM public.link_library_deadlines(lib);
    END LOOP;
    UPDATE public.deadline_links SET linked_at = now() - INTERVAL '3 days' WHERE library_id = lib;

    -- User 2 moved theirs in the first hour (another section), and nudges it again days later
    UPDATE public.deadline_links SET linked_at = now() - INTERVAL '1 hour' WHERE user_id = pg_temp.uid(2);
    PERFORM pg_temp.move(2, 'Assignment 3', '2030-03-19');
    UPDATE public.deadline_links SET linked_at = now() - INTERVAL '3 days' WHERE user_id = pg_temp.uid(2);
    PERFORM pg_temp.move(2, 'Assignment 3', '2030-03-20');
    PERFORM pg_temp.move(2, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.move(3, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.move(4, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.expect('2 real movers and 1 who set it while setting up', pg_temp.movers(1), 'nothing');
    PERFORM pg_temp.move(5, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.expect('3 real movers', pg_temp.movers(1), '2030-03-19 x3');
    RAISE NOTICE 'ok: a date set while setting up never becomes a vote';

    -- User 1 has notifications on and is told. That counts as being shown it, so moving theirs by hand
    -- afterwards is following, not a 4th vote.
    SELECT jsonb_array_length(public.claim_due_notifications_json('2030-03-01 10:00 America/Edmonton'))::text INTO got;
    PERFORM pg_temp.expect('notifications claimed as one JSON list', got, '1');
    PERFORM pg_temp.expect('the notification marked it shown',
        (SELECT seen_date::text FROM public.deadline_links WHERE user_id = pg_temp.uid(1)), '2030-03-19');
    PERFORM pg_temp.move(1, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.expect('after the notified person moved theirs', pg_temp.movers(6), '2030-03-19 x3');
    RAISE NOTICE 'ok: a notification counts as shown';

    -- A typed-in "final" that isn't named an exam is never "the final"
    UPDATE public.deadline_links SET orig_date = (now() AT TIME ZONE 'America/Edmonton')::date WHERE library_id = lib;
    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
    SELECT pg_temp.uid(u), 'ZZTEST 301', 'Final demo', DATE '2030-04-10', 'final', NULL FROM generate_series(3, 5) AS u;
    PERFORM pg_temp.expect('3 classmates typed in "Final demo"',
        (SELECT count(*)::text FROM public.final_suggestions_for(pg_temp.uid(6))), '0');
    UPDATE public.deadlines SET title = 'Final exam' WHERE title = 'Final demo' AND user_id IN (pg_temp.uid(3), pg_temp.uid(4), pg_temp.uid(5));
    PERFORM pg_temp.expect('3 classmates typed in "Final exam"',
        (SELECT to_date || ' x' || adders FROM public.final_suggestions_for(pg_temp.uid(6))), '2030-04-10 x3');
    RAISE NOTICE 'ok: only a final named an exam counts';

    -- ---------- created_at is the database's ----------
    PERFORM pg_temp.act_as(7);
    SET LOCAL ROLE authenticated;
    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, created_at)
    VALUES (pg_temp.uid(7), 'ZZTEST 301', 'Backdated', '2030-05-01', 'assignment', 's', '2020-01-01');
    UPDATE public.deadlines SET created_at = '2020-01-01' WHERE title = 'Backdated';
    SELECT created_at INTO stamp FROM public.deadlines WHERE title = 'Backdated';
    RESET ROLE;
    IF stamp < now() - INTERVAL '1 minute' THEN RAISE EXCEPTION 'FAIL: the app could set created_at to %', stamp; END IF;
    RAISE NOTICE 'ok: the app can''t set created_at';
END;
$$;

ROLLBACK;

SELECT 'ALL TESTS PASSED' AS result;
