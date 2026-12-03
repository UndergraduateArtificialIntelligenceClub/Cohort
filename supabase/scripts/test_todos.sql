-- Tests for the to-do lists: supabase/migrations/20261203120000_todos.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_todos.sql`.
--
-- It adds two test users. Everything is in one transaction that is rolled back at the end, so nothing is kept.
-- Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-0000000000f0', 'test-todo-a@ualberta.ca'),
    ('00000000-0000-4000-8000-0000000000f1', 'test-todo-b@ualberta.ca');

SET LOCAL ROLE authenticated;

-- B writes one
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f1","role":"authenticated"}';
INSERT INTO public.todos (list, body) VALUES ('today', 'B''s own to-do');

-- Everything below runs as user A
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000f0","role":"authenticated"}';

DO $$
DECLARE
    mine BIGINT;
    n INTEGER;
BEGIN
    INSERT INTO public.todos (list, body) VALUES ('remember', 'Book flights') RETURNING id INTO mine;
    IF (SELECT user_id FROM public.todos WHERE id = mine) <> '00000000-0000-4000-8000-0000000000f0' THEN
        RAISE EXCEPTION 'FAIL: the to-do should belong to whoever added it';
    END IF;
    RAISE NOTICE 'ok: add';

    IF (SELECT count(*) FROM public.todos) <> 1 THEN
        RAISE EXCEPTION 'FAIL: A can see someone else''s to-dos';
    END IF;
    RAISE NOTICE 'ok: only your own show';

    UPDATE public.todos SET list = 'today', done_at = now() WHERE id = mine;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL: A can''t move or tick off their own to-do'; END IF;
    RAISE NOTICE 'ok: move and tick off';

    -- No filter, so these would reach B's row if the policies let them
    UPDATE public.todos SET done_at = now();
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL: A changed someone else''s to-do'; END IF;
    DELETE FROM public.todos;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL: A deleted someone else''s to-do'; END IF;
    RAISE NOTICE 'ok: changing and deleting only reach your own';

    BEGIN
        INSERT INTO public.todos (list, body, user_id) VALUES ('today', 'x', '00000000-0000-4000-8000-0000000000f1');
        RAISE EXCEPTION 'FAIL: A added a to-do as someone else';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: can''t add one as someone else';
    END;

    BEGIN
        INSERT INTO public.todos (list, body) VALUES ('today', E' \n ');
        RAISE EXCEPTION 'FAIL: a blank to-do was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.todos (list, body) VALUES ('today', repeat('x', 201));
        RAISE EXCEPTION 'FAIL: a to-do over 200 characters was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO public.todos (list, body) VALUES ('someday', 'x');
        RAISE EXCEPTION 'FAIL: an unknown list was saved';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    RAISE NOTICE 'ok: blank, too long and unknown list are refused';
END;
$$;

-- Logged out: nothing at all
SET LOCAL ROLE anon;
DO $$
BEGIN
    PERFORM 1 FROM public.todos;
    RAISE EXCEPTION 'FAIL: logged out visitors can read to-dos';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok: logged out visitors get nothing';
END;
$$;

-- Deleting the account deletes the to-dos (#85)
RESET ROLE;
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-0000000000f1';
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.todos WHERE user_id = '00000000-0000-4000-8000-0000000000f1') THEN
        RAISE EXCEPTION 'FAIL: to-dos were kept after the account was deleted';
    END IF;
    RAISE NOTICE 'ok: deleted with the account';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
