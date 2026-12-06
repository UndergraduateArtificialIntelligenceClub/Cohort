-- Tests for editing and deleting messages, and forwarding being turned off:
-- supabase/migrations/20261212100000_chat_edit_delete.sql.
--
-- How to run: after running that migration and the chat migrations before it, paste the whole file into
-- Supabase → SQL Editor and run it, or `psql "$DATABASE_URL" -f supabase/scripts/test_chat_edit_delete.sql`.
--
-- Ada (A) has a chat with Bea (B) and one with Cy (C) in TEST 993, and a study group that Cy joins. Eve (E) is in none
-- of them. Everything is in one transaction that is rolled back at the end, so nothing is kept. Run the whole file
-- at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000000e0', 'test-edit-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000000e1', 'test-edit-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000000e2', 'test-edit-c@ualberta.ca', '{"full_name": "Cy Test"}'),
    ('00000000-0000-4000-8000-0000000000e4', 'test-edit-e@ualberta.ca', '{"full_name": "Eve Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES
    ('TEST 993', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e1', 'Ada', 'Bea', now(), now()),
    ('TEST 993', '00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000e2', 'Ada', 'Cy', now(), now());

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000000e0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000000e1';
    c CONSTANT UUID := '00000000-0000-4000-8000-0000000000e2';
    e CONSTANT UUID := '00000000-0000-4000-8000-0000000000e4';
    ab BIGINT;
    ac BIGINT;
    msg BIGINT;
    reply BIGINT;
    gif BIGINT;
    theirs BIGINT;
    grp BIGINT;
    group_msg BIGINT;
    changed INT;
    row_ RECORD;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT id INTO ab FROM public.study_matches WHERE user_a = a AND user_b = b;
    SELECT id INTO ac FROM public.study_matches WHERE user_a = a AND user_b = c;

    -- A group needs at least two buddies, so it's made now, while both of Ada's chats are open. Only Cy joins.
    grp := public.create_study_group('TEST 993', NULL, ARRAY[b, c]::UUID[], gen_random_uuid());

    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'study thursdya?') RETURNING id INTO msg;
    INSERT INTO public.study_messages (match_id, gif_id) VALUES (ab, 'abc123') RETURNING id INTO gif;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    INSERT INTO public.study_messages (match_id, body) VALUES (ab, 'sure') RETURNING id INTO theirs;
    INSERT INTO public.study_messages (match_id, body, reply_to) VALUES (ab, 'what time?', msg) RETURNING id INTO reply;

    -- ---------- Edit ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    UPDATE public.study_messages SET body = '  study Thursday?  ' WHERE id = msg;
    SELECT * INTO row_ FROM public.study_messages WHERE id = msg;
    IF row_.body <> 'study Thursday?' OR row_.edited_at IS NULL THEN
        RAISE EXCEPTION 'FAIL: A''s edit should be saved, trimmed, with edited_at set';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    IF (SELECT body FROM public.study_messages WHERE id = msg) <> 'study Thursday?' THEN
        RAISE EXCEPTION 'FAIL: B should see A''s edit';
    END IF;
    RAISE NOTICE 'ok: the sender can edit, and the edit is marked';

    -- Bea can't edit Ada's message: the policy finds no row
    UPDATE public.study_messages SET body = 'hacked' WHERE id = msg;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 0 THEN
        RAISE EXCEPTION 'FAIL: B edited A''s message';
    END IF;
    -- Eve can't either
    PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
    UPDATE public.study_messages SET body = 'hacked', deleted_at = now() WHERE id = msg;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 0 THEN
        RAISE EXCEPTION 'FAIL: E changed a message in a chat E isn''t in';
    END IF;
    RAISE NOTICE 'ok: nobody else can edit or delete a message';

    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    BEGIN
        UPDATE public.study_messages SET body = '   ' WHERE id = msg;
        RAISE EXCEPTION 'FAIL: A emptied a text message';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        UPDATE public.study_messages SET body = 'text on a gif' WHERE id = gif;
        RAISE EXCEPTION 'FAIL: A added text to a GIF';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    -- Only body and deleted_at can be sent
    BEGIN
        UPDATE public.study_messages SET sender = b WHERE id = msg;
        RAISE EXCEPTION 'FAIL: A changed who sent a message';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        UPDATE public.study_messages SET created_at = now() - interval '1 day' WHERE id = msg;
        RAISE EXCEPTION 'FAIL: A changed when a message was sent';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RAISE NOTICE 'ok: an edit can''t empty a message, add text to a GIF, or change anything else';

    -- ---------- Delete ----------
    UPDATE public.study_messages SET deleted_at = now() - interval '1 year' WHERE id = gif;
    SELECT * INTO row_ FROM public.study_messages WHERE id = gif;
    IF row_.gif_id IS NOT NULL OR row_.deleted_at < now() - interval '1 minute' THEN
        RAISE EXCEPTION 'FAIL: deleting should clear the GIF and use the database''s time';
    END IF;
    UPDATE public.study_messages SET deleted_at = now() WHERE id = msg;
    SELECT * INTO row_ FROM public.study_messages WHERE id = msg;
    IF row_.body IS NOT NULL OR row_.edited_at IS NOT NULL OR row_.deleted_at IS NULL THEN
        RAISE EXCEPTION 'FAIL: a deleted message should have no text left';
    END IF;
    IF public.study_message_preview(row_.body, row_.gif_id, row_.file_name) <> 'Message deleted' THEN
        RAISE EXCEPTION 'FAIL: the chat list should say "Message deleted"';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    SELECT * INTO row_ FROM public.study_messages WHERE id = reply;
    IF row_.reply_to IS DISTINCT FROM msg OR row_.body <> 'what time?' THEN
        RAISE EXCEPTION 'FAIL: B''s reply to a deleted message should stay as it was';
    END IF;
    IF (SELECT body FROM public.study_messages WHERE id = msg) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: B can still read a deleted message';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    BEGIN
        UPDATE public.study_messages SET body = 'back again' WHERE id = msg;
        RAISE EXCEPTION 'FAIL: A edited a deleted message';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    BEGIN
        UPDATE public.study_messages SET deleted_at = NULL WHERE id = msg;
        RAISE EXCEPTION 'FAIL: A brought a deleted message back';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: delete clears a message for everyone, keeps replies, and can''t be undone';

    -- ---------- Only while the chat is open ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.end_study_match(ab);
    UPDATE public.study_messages SET deleted_at = now() WHERE id = theirs;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 0 THEN
        RAISE EXCEPTION 'FAIL: B deleted a message after the chat ended';
    END IF;
    RAISE NOTICE 'ok: nothing can be edited or deleted once a chat has ended';

    -- ---------- Groups (#137) ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    PERFORM public.respond_to_study_group_invite(
        (SELECT invite_id FROM public.my_study_group_invites() WHERE conversation_id = grp), true);
    INSERT INTO public.study_messages (conversation_id, body) VALUES (grp, 'hi all') RETURNING id INTO group_msg;
    UPDATE public.study_messages SET body = 'hi everyone' WHERE id = group_msg;
    IF (SELECT edited_at FROM public.study_messages WHERE id = group_msg) IS NULL THEN
        RAISE EXCEPTION 'FAIL: C should be able to edit in a group C is in';
    END IF;
    PERFORM public.leave_study_group(grp);
    UPDATE public.study_messages SET deleted_at = now() WHERE id = group_msg;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 0 THEN
        RAISE EXCEPTION 'FAIL: C deleted a group message after leaving';
    END IF;
    RAISE NOTICE 'ok: in a group, only an active member can edit or delete their own messages';

    -- ---------- Forwarding is off ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    BEGIN
        INSERT INTO public.study_messages (match_id, body, forwarded) VALUES (ac, 'see you there', true);
        RAISE EXCEPTION 'FAIL: A forwarded a message';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    -- Apps that haven't reloaded still send forwarded = false with every message
    INSERT INTO public.study_messages (match_id, body, forwarded) VALUES (ac, 'hey Cy', false);
    RAISE NOTICE 'ok: new forwards are refused, ordinary messages still send';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
