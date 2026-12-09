-- Tests for the invite contest: supabase/migrations/20261230160000_invite_contest.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_invite_contest.sql`. One transaction, rolled back at the end.
--
-- The counting rules are checked through contest_invites() with a window around now, since the real contest is in
-- 2027. Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

-- Ada and Bea invite. Tim is on the team. New1-New4 are new accounts; Old had an account before the window.
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at) VALUES
    ('00000000-0000-4000-8000-0000000006a0', 'test-contest-ada@ualberta.ca', '{"full_name": "Ada Test"}', now() - interval '30 days'),
    ('00000000-0000-4000-8000-0000000006a1', 'test-contest-bea@ualberta.ca', '{"full_name": "Bea Test"}', now() - interval '30 days'),
    ('00000000-0000-4000-8000-0000000006a2', 'test-contest-tim@ualberta.ca', '{"full_name": "Tim Test"}', now() - interval '30 days'),
    ('00000000-0000-4000-8000-0000000006b0', 'test-contest-n1@ualberta.ca', '{"full_name": "Nia Test"}', now()),
    ('00000000-0000-4000-8000-0000000006b1', 'test-contest-n2@ualberta.ca', '{"full_name": "Ned Test"}', now()),
    ('00000000-0000-4000-8000-0000000006b2', 'test-contest-n3@ualberta.ca', '{"full_name": "Noa Test"}', now()),
    ('00000000-0000-4000-8000-0000000006b3', 'test-contest-n4@ualberta.ca', '{"full_name": "Nat Test"}', now()),
    ('00000000-0000-4000-8000-0000000006c0', 'test-contest-old@ualberta.ca', '{"full_name": "Ole Test"}', now() - interval '30 days');

INSERT INTO public.metrics_admins (user_id) VALUES ('00000000-0000-4000-8000-0000000006a2');

CREATE FUNCTION pg_temp.act_as(p_user UUID)
RETURNS void
LANGUAGE sql
AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- Accepting a link records who brought whom, once: New1 takes Ada's link, then Bea's, and counts for Ada only
DO $$
DECLARE
    ada CONSTANT UUID := '00000000-0000-4000-8000-0000000006a0';
    bea CONSTANT UUID := '00000000-0000-4000-8000-0000000006a1';
    n1 CONSTANT UUID := '00000000-0000-4000-8000-0000000006b0';
    ada_code TEXT;
    bea_code TEXT;
BEGIN
    PERFORM pg_temp.act_as(ada);
    ada_code := public.my_friend_link();
    PERFORM pg_temp.act_as(bea);
    bea_code := public.my_friend_link();
    PERFORM pg_temp.act_as(n1);
    PERFORM public.accept_friend_link(ada_code);
    PERFORM public.accept_friend_link(bea_code);
    IF (SELECT inviter FROM public.invite_joins WHERE invitee = n1) IS DISTINCT FROM ada
       OR (SELECT count(*) FROM public.invite_joins WHERE invitee = n1) <> 1 THEN
        RAISE EXCEPTION 'FAIL: the first accepted link isn''t the one that brought New1';
    END IF;
    RAISE NOTICE 'ok: accepting a link records who brought you, once';
END;
$$;

-- The rest, recorded directly
INSERT INTO public.invite_joins (invitee, inviter, joined_at) VALUES
    ('00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006a1', now() - interval '2 hours'), -- Ned → Bea
    ('00000000-0000-4000-8000-0000000006b2', '00000000-0000-4000-8000-0000000006a1', now() - interval '1 hour'),  -- Noa → Bea, no course yet
    ('00000000-0000-4000-8000-0000000006b3', '00000000-0000-4000-8000-0000000006a2', now()),                      -- Nat → Tim (team)
    ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006a0', now());                      -- Old → Ada

-- Everyone but Noa puts a course on Cohort
INSERT INTO public.deadlines (user_id, course, title, date, category, source_text, created_at)
SELECT u, 'TEST 996', 'Lab 1', (now() AT TIME ZONE 'America/Edmonton')::date + 3, 'lab', 'x',
       -- Ned added his course 90 minutes ago, the others just now
       CASE WHEN u = '00000000-0000-4000-8000-0000000006b1' THEN now() - interval '90 minutes' ELSE now() END
FROM unnest(ARRAY[
    '00000000-0000-4000-8000-0000000006b0', '00000000-0000-4000-8000-0000000006b1',
    '00000000-0000-4000-8000-0000000006b3', '00000000-0000-4000-8000-0000000006c0'
]::uuid[]) AS u;

DO $$
DECLARE
    ada CONSTANT UUID := '00000000-0000-4000-8000-0000000006a0';
    bea CONSTANT UUID := '00000000-0000-4000-8000-0000000006a1';
    tim CONSTANT UUID := '00000000-0000-4000-8000-0000000006a2';
    win_start CONSTANT TIMESTAMPTZ := now() - interval '1 day';
    win_end CONSTANT TIMESTAMPTZ := now() + interval '1 day';
BEGIN
    -- Ada: New1 counts, Old doesn't (account from before). Bea: Ned counts, Noa waits for a course.
    IF (SELECT invites FROM public.contest_invites(win_start, win_end) WHERE inviter = ada) IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'FAIL: Ada should have 1 (an account from before the contest doesn''t count)';
    END IF;
    IF (SELECT invites FROM public.contest_invites(win_start, win_end) WHERE inviter = bea) IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'FAIL: Bea should have 1 (someone with no course yet doesn''t count), got %', (SELECT invites FROM public.contest_invites(win_start, win_end) WHERE inviter = bea);
    END IF;
    IF EXISTS (SELECT 1 FROM public.contest_invites(win_start, win_end) WHERE inviter = tim) THEN
        RAISE EXCEPTION 'FAIL: a team account is on the board';
    END IF;
    -- Nothing counts outside the window
    IF EXISTS (SELECT 1 FROM public.contest_invites(now() + interval '1 day', now() + interval '2 days')) THEN
        RAISE EXCEPTION 'FAIL: invites counted before the contest started';
    END IF;
    RAISE NOTICE 'ok: only new accounts with a course count, team accounts don''t, and only in the window';

    -- Ties go to whoever got there first: Bea's (Ned, 90 minutes ago) counted before Ada's (New1, just now)
    IF (SELECT counted_at FROM public.contest_invites(win_start, win_end) WHERE inviter = bea)
       >= (SELECT counted_at FROM public.contest_invites(win_start, win_end) WHERE inviter = ada) THEN
        RAISE EXCEPTION 'FAIL: the tie break time is wrong';
    END IF;
    RAISE NOTICE 'ok: ties go to whoever got there first';
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    board JSONB;
BEGIN
    -- The board works for anyone logged in (empty before January 4, 2027), and the table behind it is closed
    PERFORM pg_temp.act_as('00000000-0000-4000-8000-0000000006a1');
    board := public.invite_board();
    IF board -> 'top' IS NULL OR board -> 'me' ->> 'invites' IS NULL OR board ->> 'ends_at' IS NULL THEN
        RAISE EXCEPTION 'FAIL: invite_board() is missing parts: %', board;
    END IF;
    BEGIN
        PERFORM 1 FROM public.invite_joins;
        RAISE EXCEPTION 'FAIL: invite_joins can be read directly';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM 1 FROM public.contest_invites(now(), now());
        RAISE EXCEPTION 'FAIL: contest_invites() can be called directly';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: the board is the only way in';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
