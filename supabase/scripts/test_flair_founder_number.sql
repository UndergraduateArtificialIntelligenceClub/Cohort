-- Tests for the First 100 badge's number in chats: supabase/migrations/20261231100000_flair_founder_number.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_flair_founder_number.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000007a0', 'test-founder-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000007a1', 'test-founder-b@ualberta.ca', '{"full_name": "Ben Test"}');

-- Ada has a member number and pins First 100; Ada and Ben are friends
INSERT INTO public.terms_acceptances (user_id, version) VALUES ('00000000-0000-4000-8000-0000000007a0', 'test-v1');
INSERT INTO public.equipped_items (user_id, pinned_badges)
VALUES ('00000000-0000-4000-8000-0000000007a0', '{first-100}');
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
VALUES (NULL, '00000000-0000-4000-8000-0000000007a0', '00000000-0000-4000-8000-0000000007a1', 'Ada', 'Ben');

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    ada CONSTANT UUID := '00000000-0000-4000-8000-0000000007a0';
    ben CONSTANT UUID := '00000000-0000-4000-8000-0000000007a1';
    chat BIGINT;
    shown INT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
    SELECT c.id INTO chat FROM public.conversations c
    JOIN public.study_matches m ON m.id = c.match_id
    WHERE m.user_a = ada AND m.user_b = ben;

    SELECT founder_number INTO shown FROM public.conversation_flair(chat) WHERE user_id = ada;
    IF shown IS NULL THEN
        RAISE EXCEPTION 'FAIL: Ben doesn''t see the number on Ada''s pinned First 100 badge';
    END IF;
    RAISE NOTICE 'ok: a pinned First 100 shows its number to people in the chat';
END;
$$;

RESET ROLE;

-- Unpinned: no number
UPDATE public.equipped_items SET pinned_badges = '{}' WHERE user_id = '00000000-0000-4000-8000-0000000007a0';

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    ada CONSTANT UUID := '00000000-0000-4000-8000-0000000007a0';
    ben CONSTANT UUID := '00000000-0000-4000-8000-0000000007a1';
    chat BIGINT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
    SELECT c.id INTO chat FROM public.conversations c
    JOIN public.study_matches m ON m.id = c.match_id
    WHERE m.user_a = ada AND m.user_b = ben;
    IF EXISTS (SELECT 1 FROM public.conversation_flair(chat) WHERE user_id = ada AND founder_number IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL: the number shows without First 100 pinned';
    END IF;
    RAISE NOTICE 'ok: without the badge pinned, the number stays hidden';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
