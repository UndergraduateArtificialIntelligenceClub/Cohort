-- Tests for stickers stuck on a message: supabase/migrations/20261226100000_stuck_stickers.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_stuck_stickers.sql`. One transaction, rolled back at the end.
--
-- Ada (A) and Bea (B) share a chat in TEST 993; Eve (E) isn't in it.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000005a0', 'test-stuck-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000005b0', 'test-stuck-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000005e0', 'test-stuck-e@ualberta.ca', '{"full_name": "Eve Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES ('TEST 993', '00000000-0000-4000-8000-0000000005a0', '00000000-0000-4000-8000-0000000005b0', 'Ada', 'Bea', now(), now());

-- Bea's sticker picture, as storage would have it after upload
INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES
    ('stickers', '00000000-0000-4000-8000-0000000052b1', '00000000-0000-4000-8000-0000000005b0', '{"size": 1000}');

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000005a0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000005b0';
    e CONSTANT UUID := '00000000-0000-4000-8000-0000000005e0';
    b_sticker CONSTANT UUID := '00000000-0000-4000-8000-0000000052b1';
    chat BIGINT;
    msg BIGINT;
    r RECORD;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT conversation_id INTO chat FROM public.my_study_conversations() WHERE course = 'TEST 993';
    INSERT INTO public.study_messages (conversation_id, body) VALUES (chat, 'midterm is cancelled!!') RETURNING id INTO msg;

    -- Bea sticks her sticker on Ada's message, then moves it
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.stickers (id) VALUES (b_sticker);
    INSERT INTO public.study_message_reactions (message_id, sticker_id, sticker_x, sticker_y, sticker_size, sticker_turn)
    VALUES (msg, b_sticker, 0.9, 0.1, 1.2, -15);
    UPDATE public.study_message_reactions SET sticker_x = 0.5, sticker_y = 0.5, sticker_size = 0.8, sticker_turn = 30
    WHERE message_id = msg;

    -- Only within the limits, and all four or none
    BEGIN
        UPDATE public.study_message_reactions SET sticker_size = 3 WHERE message_id = msg;
        RAISE EXCEPTION 'FAIL: a sticker was made 3 times bigger';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    BEGIN
        UPDATE public.study_message_reactions SET sticker_x = 1.5 WHERE message_id = msg;
        RAISE EXCEPTION 'FAIL: a sticker was put off the message';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    BEGIN
        UPDATE public.study_message_reactions SET sticker_turn = NULL WHERE message_id = msg;
        RAISE EXCEPTION 'FAIL: a sticker kept half its place';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    RAISE NOTICE 'ok: a sticker can be stuck, moved, sized and turned within the limits';

    -- Ada sees it where Bea put it
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT * INTO r FROM public.study_message_reactions WHERE message_id = msg AND user_id = b;
    IF r.sticker_id IS DISTINCT FROM b_sticker OR r.sticker_x <> 0.5::real OR r.sticker_y <> 0.5::real OR r.sticker_size <> 0.8::real
       OR r.sticker_turn <> 30::real THEN
        RAISE EXCEPTION 'FAIL: Ada doesn''t see the sticker where Bea put it';
    END IF;
    -- and can't move Bea's
    UPDATE public.study_message_reactions SET sticker_x = 0.1 WHERE message_id = msg AND user_id = b;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    IF (SELECT sticker_x FROM public.study_message_reactions WHERE message_id = msg) <> 0.5 THEN
        RAISE EXCEPTION 'FAIL: Ada moved Bea''s sticker';
    END IF;

    -- Eve can't see it
    PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM public.study_message_reactions WHERE message_id = msg) THEN
        RAISE EXCEPTION 'FAIL: someone outside the chat saw a stuck sticker';
    END IF;
    RAISE NOTICE 'ok: everyone in the chat sees it in place, nobody else moves or sees it';

    -- Switching to an emoji takes the sticker off, place and all
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    UPDATE public.study_message_reactions SET emoji = '🎉' WHERE message_id = msg;
    SELECT * INTO r FROM public.study_message_reactions WHERE message_id = msg;
    IF r.sticker_id IS NOT NULL OR r.sticker_x IS NOT NULL OR r.sticker_size IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: an emoji reaction kept a sticker''s place';
    END IF;
    -- A place with no sticker is dropped
    UPDATE public.study_message_reactions SET sticker_x = 0.5, sticker_y = 0.5, sticker_size = 1, sticker_turn = 0
    WHERE message_id = msg;
    IF (SELECT sticker_x FROM public.study_message_reactions WHERE message_id = msg) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: a place was kept without a sticker';
    END IF;
    RAISE NOTICE 'ok: picking an emoji or taking it back clears the place';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
