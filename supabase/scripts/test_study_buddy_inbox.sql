-- Tests for the study buddy inbox: supabase/migrations/20261201140000_study_buddy_inbox.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_study_buddy_inbox.sql`.
--
-- A has three chats in TEST 995: with B (B wrote last, A hasn't seen it), with C (A wrote last) and with D
-- (ended). B and C also have a chat of their own. Everything is in one transaction that is rolled back at the
-- end, so nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000e0', 'test-inbox-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000e1', 'test-inbox-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000e2', 'test-inbox-c@ualberta.ca', '{"full_name": "Cy Test"}'),
    ('00000000-0000-4000-8000-0000000000e3', 'test-inbox-d@ualberta.ca', '{"full_name": "Dee Test"}');

-- A opened the chat with B two hours ago, and with C an hour ago. B and C have never opened their chat.
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, ended_at, created_at)
VALUES
    ('TEST 995', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e1', 'Ada', 'Bea',
     now() - interval '2 hours', NULL, now() - interval '3 days'),
    ('TEST 995', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e2', 'Ada', 'Cy',
     now() - interval '1 hour', NULL, now() - interval '2 days'),
    ('TEST 995', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e3', 'Ada', 'Dee',
     now(), now(), now() - interval '1 day'),
    ('TEST 995', '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2', 'Bea', 'Cy',
     NULL, NULL, now() - interval '1 day');

-- A–B: A wrote, then B wrote a long message after A last looked (30 minutes ago, so B's chat is the newest).
-- A–C: C wrote, A read it, then A replied (90 minutes ago).
INSERT INTO public.study_messages (match_id, sender, body, created_at)
SELECT m.id, msg.sender, msg.body, msg.created_at
FROM public.study_matches m
JOIN (VALUES
    ('00000000-0000-4000-8000-0000000000e1'::uuid, '00000000-0000-4000-8000-0000000000e0'::uuid, 'hi Bea',
     now() - interval '3 hours'),
    ('00000000-0000-4000-8000-0000000000e1'::uuid, '00000000-0000-4000-8000-0000000000e1'::uuid, repeat('x', 300),
     now() - interval '30 minutes'),
    ('00000000-0000-4000-8000-0000000000e2'::uuid, '00000000-0000-4000-8000-0000000000e2'::uuid, 'hi Ada',
     now() - interval '4 hours'),
    ('00000000-0000-4000-8000-0000000000e2'::uuid, '00000000-0000-4000-8000-0000000000e0'::uuid, 'see you at Cameron',
     now() - interval '90 minutes')
) msg (partner, sender, body, created_at)
    ON m.user_a = '00000000-0000-4000-8000-0000000000e0' AND m.user_b = msg.partner;

-- As A
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000e0","role":"authenticated"}';

DO $$
DECLARE
    names TEXT[];
    with_b RECORD;
    with_c RECORD;
BEGIN
    SELECT array_agg(user_b_name ORDER BY ord) INTO names
    FROM public.my_study_chats() WITH ORDINALITY AS t (id, course, user_a, user_b, user_a_name, user_b_name, ended_at,
        created_at, last_body, last_from_me, last_at, unread, ord);
    IF names IS DISTINCT FROM ARRAY['Bea', 'Cy'] THEN
        RAISE EXCEPTION 'FAIL: A should see Bea then Cy (newest message first, ended chat and others'' chats left out), got %', names;
    END IF;
    RAISE NOTICE 'ok: only my active chats, newest activity first';

    SELECT * INTO with_b FROM public.my_study_chats() WHERE user_b_name = 'Bea';
    IF NOT with_b.unread OR with_b.last_from_me OR char_length(with_b.last_body) <> 140 THEN
        RAISE EXCEPTION 'FAIL: chat with Bea should be unread, from her, and cut to 140 characters';
    END IF;
    SELECT * INTO with_c FROM public.my_study_chats() WHERE user_b_name = 'Cy';
    IF with_c.unread OR NOT with_c.last_from_me OR with_c.last_body <> 'see you at Cameron' THEN
        RAISE EXCEPTION 'FAIL: chat with Cy should be read, with my reply as the preview';
    END IF;
    IF (SELECT count(*) FROM public.my_study_chats() WHERE unread) <> public.study_buddy_unread_count() THEN
        RAISE EXCEPTION 'FAIL: unread rows should match the nav badge count';
    END IF;
    RAISE NOTICE 'ok: previews, who wrote last and unread match the badge';

    -- Opening the chat clears its dot
    PERFORM public.mark_study_match_read(with_b.id);
    IF EXISTS (SELECT 1 FROM public.my_study_chats() WHERE unread) THEN
        RAISE EXCEPTION 'FAIL: opening the chat with Bea should mark it read';
    END IF;
    RAISE NOTICE 'ok: opening a chat marks it read';
END;
$$;

-- As C: a match C has never opened is unread even with no messages. last_at is null, which is what the app checks
-- for "New match. Say hi!" (last_body says "Message deleted" here since study_message_preview() in
-- 20261212100000_chat_edit_delete.sql, and the app ignores it when last_at is null).
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000e2","role":"authenticated"}';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.my_study_chats() WHERE user_a_name = 'Bea' AND unread AND last_at IS NULL) THEN
        RAISE EXCEPTION 'FAIL: C''s new match with Bea should be unread with no preview';
    END IF;
    RAISE NOTICE 'ok: a brand new match shows as unread with no preview';
END;
$$;

-- Not logged in: no access
RESET ROLE;
SET LOCAL ROLE anon;

DO $$
BEGIN
    BEGIN
        PERFORM public.my_study_chats();
        RAISE EXCEPTION 'FAIL: anon could call my_study_chats';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: logged-out callers are refused';
    END;
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
