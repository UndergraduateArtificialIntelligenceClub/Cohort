-- Tests for "How cooked are you?", "How ready are you?" and the done time:
-- supabase/migrations/20261203130000_done_at.sql, 20261203140000_cooked_poll.sql and 20261203160000_ready_poll.sql.
--
-- How to run: after running all three migrations, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_cooked_poll.sql`.
--
-- It adds seven test users who all wrote the same made-up midterm today, and has them answer one at a time.
-- Everything is in one transaction that is rolled back at the end, so nothing is kept. Run the whole file at
-- once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email)
SELECT ('00000000-0000-4000-8000-00000000c00' || n)::uuid, 'test-cooked-' || n || '@ualberta.ca'
FROM generate_series(1, 7) AS n;

-- Everyone has the same midterm today (Edmonton time). User 1 also has a quiz next week, an old final and a
-- personal item, none of which can be answered about. User 7's midterm is in another course.
INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text)
SELECT ('00000000-0000-4000-8000-0000000ce00' || n)::uuid, ('00000000-0000-4000-8000-00000000c00' || n)::uuid,
       CASE WHEN n = 7 THEN 'ZZTEST 999' ELSE 'ZZTEST 101' END, 'Midterm',
       (now() AT TIME ZONE 'America/Edmonton')::date, 'midterm', 's'
FROM generate_series(1, 7) AS n;

INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text) VALUES
    ('00000000-0000-4000-8000-0000000ce011', '00000000-0000-4000-8000-00000000c001', 'ZZTEST 101', 'Quiz 9', (now() AT TIME ZONE 'America/Edmonton')::date + 7, 'quiz', 's'),
    ('00000000-0000-4000-8000-0000000ce012', '00000000-0000-4000-8000-00000000c001', 'ZZTEST 101', 'Old final', (now() AT TIME ZONE 'America/Edmonton')::date - 8, 'final', 's'),
    ('00000000-0000-4000-8000-0000000ce013', '00000000-0000-4000-8000-00000000c001', 'ZZTEST 101', 'Assignment', (now() AT TIME ZONE 'America/Edmonton')::date, 'assignment', 's'),
    ('00000000-0000-4000-8000-0000000ce014', '00000000-0000-4000-8000-00000000c001', NULL, 'Dentist', (now() AT TIME ZONE 'America/Edmonton')::date, 'personal', NULL);

DO $$
DECLARE
    result JSONB;
    got TEXT;
    stamp TIMESTAMPTZ;
BEGIN
    -- ---------- Done time ----------
    SELECT done_at INTO stamp FROM public.deadlines WHERE id = '00000000-0000-4000-8000-0000000ce013';
    IF stamp IS NOT NULL THEN RAISE EXCEPTION 'FAIL: a new deadline has a done time'; END IF;
    UPDATE public.deadlines SET done = TRUE WHERE id = '00000000-0000-4000-8000-0000000ce013';
    SELECT done_at INTO stamp FROM public.deadlines WHERE id = '00000000-0000-4000-8000-0000000ce013';
    IF stamp IS NULL THEN RAISE EXCEPTION 'FAIL: ticking done didn''t record the time'; END IF;
    -- Another edit, even one that tries to set it, keeps the first time
    UPDATE public.deadlines SET title = 'Assignment 1', done_at = '2000-01-01' WHERE id = '00000000-0000-4000-8000-0000000ce013';
    IF (SELECT done_at FROM public.deadlines WHERE id = '00000000-0000-4000-8000-0000000ce013') IS DISTINCT FROM stamp THEN
        RAISE EXCEPTION 'FAIL: the done time changed on a later edit';
    END IF;
    UPDATE public.deadlines SET done = FALSE WHERE id = '00000000-0000-4000-8000-0000000ce013';
    IF (SELECT done_at FROM public.deadlines WHERE id = '00000000-0000-4000-8000-0000000ce013') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: unticking kept the done time';
    END IF;
    RAISE NOTICE 'ok: done time';

    -- ---------- Who can answer about what ----------
    -- Pretend to be test user 1. "true" makes it last until the end of the transaction, like SET LOCAL.
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000c001","role":"authenticated"}', true);

    BEGIN
        PERFORM public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce002', 3);
        RAISE EXCEPTION 'FAIL: answered about someone else''s exam';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce011', 3);
        RAISE EXCEPTION 'FAIL: answered about an exam that hasn''t happened';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce012', 3);
        RAISE EXCEPTION 'FAIL: answered more than a week after the exam';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce013', 3);
        RAISE EXCEPTION 'FAIL: answered about an assignment';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce014', 3);
        RAISE EXCEPTION 'FAIL: answered about a personal item';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce001', 6);
        RAISE EXCEPTION 'FAIL: took an answer of 6';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: only your own quizzes and exams, from the day until a week after';

    -- ---------- Results need 5 answers ----------
    -- Users 1 to 4 answer: still under 5, so no counts, only how many have answered
    result := public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce001', 4);
    IF result IS DISTINCT FROM '{"scope":"none","total":1}'::jsonb THEN RAISE EXCEPTION 'FAIL: first answer got %', result; END IF;
    IF NOT (SELECT done FROM public.deadlines WHERE id = '00000000-0000-4000-8000-0000000ce001') THEN
        RAISE EXCEPTION 'FAIL: answering didn''t tick the exam done';
    END IF;
    FOR n IN 2..4 LOOP
        PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000c00' || n || '","role":"authenticated"}', true);
        result := public.cast_cooked_vote(('00000000-0000-4000-8000-0000000ce00' || n)::uuid, 5);
    END LOOP;
    IF result->>'scope' <> 'none' OR (result->>'total')::int <> 4 OR result ? 'counts' THEN
        RAISE EXCEPTION 'FAIL: 4 answers got %', result;
    END IF;

    -- User 7, in another course the same week, makes 5 across campus: the campus totals show, not the class's
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000c007","role":"authenticated"}', true);
    result := public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce007', 1);
    IF result->>'scope' <> 'campus' OR (result->>'total')::int < 5 THEN RAISE EXCEPTION 'FAIL: campus result was %', result; END IF;

    -- User 5 makes 5 in the class: now the class's own counts, in order 1 to 5
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000c005","role":"authenticated"}', true);
    result := public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce005', 2);
    IF result IS DISTINCT FROM '{"scope":"class","total":5,"counts":[0,1,0,1,3]}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: class result was %', result;
    END IF;
    RAISE NOTICE 'ok: results only from 5 answers, class first, then campus';

    -- Answering again changes the answer instead of adding one
    result := public.cast_cooked_vote('00000000-0000-4000-8000-0000000ce005', 3);
    IF result IS DISTINCT FROM '{"scope":"class","total":5,"counts":[0,0,1,1,3]}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: changed answer gave %', result;
    END IF;
    RAISE NOTICE 'ok: one answer each';

    -- my_cooked_votes: only mine, with the totals
    SELECT string_agg(course || ' ' || answer || ' ' || (results->>'scope'), ', ') INTO got FROM public.my_cooked_votes();
    IF got IS DISTINCT FROM 'ZZTEST 101 3 class' THEN RAISE EXCEPTION 'FAIL: my_cooked_votes gave %', got; END IF;

    -- User 6 hasn't answered, so gets nothing back
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000c006","role":"authenticated"}', true);
    IF EXISTS (SELECT 1 FROM public.my_cooked_votes()) THEN RAISE EXCEPTION 'FAIL: results without answering'; END IF;
    RAISE NOTICE 'ok: answer first';

    -- ---------- How ready are you? ----------
    -- User 6 has the midterm today, so can still say how ready they feel. It's a separate count from "cooked":
    -- nobody else has answered it, so there are no totals, and the exam isn't ticked done.
    result := public.cast_exam_vote('00000000-0000-4000-8000-0000000ce006', 'ready', 5);
    IF result IS DISTINCT FROM '{"scope":"none","total":1}'::jsonb THEN RAISE EXCEPTION 'FAIL: first ready answer got %', result; END IF;
    IF (SELECT done FROM public.deadlines WHERE id = '00000000-0000-4000-8000-0000000ce006') THEN
        RAISE EXCEPTION 'FAIL: saying how ready you are ticked the exam done';
    END IF;
    -- The "cooked" totals for the class are unchanged by it
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000c005","role":"authenticated"}', true);
    SELECT string_agg(kind || ' ' || (results->>'total'), ', ' ORDER BY kind) INTO got FROM public.my_exam_votes();
    IF got IS DISTINCT FROM 'cooked 5' THEN RAISE EXCEPTION 'FAIL: my_exam_votes gave %', got; END IF;
    -- One person can answer both questions about the same exam
    result := public.cast_exam_vote('00000000-0000-4000-8000-0000000ce005', 'ready', 1);
    SELECT string_agg(kind || ' ' || answer, ', ' ORDER BY kind) INTO got FROM public.my_exam_votes();
    IF got IS DISTINCT FROM 'cooked 3, ready 1' THEN RAISE EXCEPTION 'FAIL: both answers gave %', got; END IF;
    -- The older function still only returns the "cooked" one
    SELECT count(*)::text INTO got FROM public.my_cooked_votes();
    IF got IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'FAIL: my_cooked_votes returned % rows', got; END IF;

    -- Ready opens 3 days before and closes once the exam day has passed
    PERFORM set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000c001","role":"authenticated"}', true);
    BEGIN
        PERFORM public.cast_exam_vote('00000000-0000-4000-8000-0000000ce011', 'ready', 3);
        RAISE EXCEPTION 'FAIL: said how ready a week before the exam';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.cast_exam_vote('00000000-0000-4000-8000-0000000ce012', 'ready', 3);
        RAISE EXCEPTION 'FAIL: said how ready after the exam';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.cast_exam_vote('00000000-0000-4000-8000-0000000ce001', 'vibes', 3);
        RAISE EXCEPTION 'FAIL: took a made-up question';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    UPDATE public.deadlines SET date = date - 4 WHERE id = '00000000-0000-4000-8000-0000000ce011';
    result := public.cast_exam_vote('00000000-0000-4000-8000-0000000ce011', 'ready', 3);
    IF result->>'scope' IS NULL THEN RAISE EXCEPTION 'FAIL: ready answer 3 days before got %', result; END IF;
    RAISE NOTICE 'ok: how ready are you';

    -- Deleting the exam keeps the answer (for term wrapped), without the link
    DELETE FROM public.deadlines WHERE id = '00000000-0000-4000-8000-0000000ce001';
    IF NOT EXISTS (SELECT 1 FROM public.cooked_votes
                   WHERE user_id = '00000000-0000-4000-8000-00000000c001' AND kind = 'cooked' AND deadline_id IS NULL AND answer = 4) THEN
        RAISE EXCEPTION 'FAIL: the answer went with its deadline';
    END IF;
    RAISE NOTICE 'ok: answers outlive their deadline';

    -- ---------- Grants ----------
    IF has_function_privilege('authenticated', 'public.exam_poll_results(text, text, text, date)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.cast_cooked_vote(uuid, int)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.cast_exam_vote(uuid, text, int)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.cast_exam_vote(uuid, text, int)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.my_exam_votes()', 'EXECUTE')
       OR has_table_privilege('authenticated', 'public.cooked_votes', 'INSERT')
       OR has_table_privilege('authenticated', 'public.cooked_votes', 'UPDATE')
       OR has_table_privilege('anon', 'public.cooked_votes', 'SELECT') THEN
        RAISE EXCEPTION 'FAIL: the poll''s table or totals are open too wide';
    END IF;
    RAISE NOTICE 'ok: grants';
END $$;

-- Row-level security: logged in as user 2, only user 2's answer is readable
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000c002","role":"authenticated"}';
DO $$
BEGIN
    IF (SELECT count(*) FROM public.cooked_votes WHERE user_id <> '00000000-0000-4000-8000-00000000c002') <> 0
       OR (SELECT count(*) FROM public.cooked_votes) <> 1 THEN
        RAISE EXCEPTION 'FAIL: a user can read % answers, expected only their own', (SELECT count(*) FROM public.cooked_votes);
    END IF;
    RAISE NOTICE 'ok: answers are private';
END $$;
RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
