-- Tests for the planner, stickers, chat cards (shared deadlines, study sessions), coins, quests, badges, the shop
-- and session reminders: supabase/migrations/20261216100000_planner.sql to 20261216140000_session_reminders.sql,
-- and who can see a planned session (20270105100000_see_planned_sessions.sql).
--
-- How to run: after running those migrations, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_cohort_2.sql`.
--
-- Ada (A) and Bea (B) have a chat in TEST 995. Eve (E) shares nothing with them. Everything is in one transaction
-- that is rolled back at the end, so nothing is kept. Run the whole file at once; running only part of it may skip
-- the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000002a0', 'test-c2-a@ualberta.ca', '{"full_name": "Ada Test"}'),
    ('00000000-0000-4000-8000-0000000002b0', 'test-c2-b@ualberta.ca', '{"full_name": "Bea Test"}'),
    ('00000000-0000-4000-8000-0000000002e0', 'test-c2-e@ualberta.ca', '{"full_name": "Eve Test"}');

INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at, user_b_read_at)
VALUES ('TEST 995', '00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002b0', 'Ada', 'Bea', now(), now());

-- Deadlines saved a week ago (so they pay), one saved on the day it's due (doesn't), and a personal item (never pays)
INSERT INTO public.deadlines (id, user_id, course, title, date, category, source_text, created_at) VALUES
    ('00000000-0000-4000-8000-00000000d001', '00000000-0000-4000-8000-0000000002a0', 'TEST 995', 'Lab 1',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', 'x', now() - interval '7 days'),
    ('00000000-0000-4000-8000-00000000d002', '00000000-0000-4000-8000-0000000002a0', 'TEST 995', 'Midterm',
     (now() AT TIME ZONE 'America/Edmonton')::date + 5, 'midterm', 'x', now() - interval '7 days'),
    ('00000000-0000-4000-8000-00000000d003', '00000000-0000-4000-8000-0000000002a0', 'TEST 995', 'Lab 2',
     (now() AT TIME ZONE 'America/Edmonton')::date, 'lab', 'x', now()),
    ('00000000-0000-4000-8000-00000000d004', '00000000-0000-4000-8000-0000000002a0', NULL, 'Dentist',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'personal', NULL, now() - interval '7 days'),
    ('00000000-0000-4000-8000-00000000d0e0', '00000000-0000-4000-8000-0000000002e0', 'TEST 996', 'Eve''s lab',
     (now() AT TIME ZONE 'America/Edmonton')::date + 1, 'lab', 'x', now() - interval '7 days');

-- Sticker pictures, as storage would have them after upload
INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES
    ('stickers', '00000000-0000-4000-8000-0000000051a1', '00000000-0000-4000-8000-0000000002a0', '{"size": 1000}'),
    ('stickers', '00000000-0000-4000-8000-0000000051e1', '00000000-0000-4000-8000-0000000002e0', '{"size": 1000}');

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000002a0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000002b0';
    e CONSTANT UUID := '00000000-0000-4000-8000-0000000002e0';
    a_sticker CONSTANT UUID := '00000000-0000-4000-8000-0000000051a1';
    e_sticker CONSTANT UUID := '00000000-0000-4000-8000-0000000051e1';
    chat BIGINT;
    msg BIGINT;
    card BIGINT;
    session BIGINT;
    balance INT;
    n INT;
    t1 BIGINT;
    t2 BIGINT;
    t3 BIGINT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    SELECT conversation_id INTO chat FROM public.my_study_conversations() WHERE course = 'TEST 995';

    -- ---------- Planner ----------
    BEGIN
        INSERT INTO public.todos (list, body, deadline_id) VALUES ('today', 'Work on Eve''s lab', '00000000-0000-4000-8000-00000000d0e0');
        RAISE EXCEPTION 'FAIL: a to-do pointed at someone else''s deadline';
    EXCEPTION WHEN raise_exception THEN
        RAISE NOTICE 'ok: "Add to today" only takes your own deadlines';
    END;
    INSERT INTO public.todos (list, body, deadline_id, at) VALUES ('today', 'Work on Midterm', '00000000-0000-4000-8000-00000000d002', '19:00')
        RETURNING id INTO t1;
    INSERT INTO public.todos (list, body) VALUES ('today', 'Groceries') RETURNING id INTO t2;
    INSERT INTO public.todos (list, body) VALUES ('today', 'Email TA') RETURNING id INTO t3;
    UPDATE public.todos SET done_at = now() WHERE id IN (t1, t2);
    IF public.my_coins() <> 0 THEN
        RAISE EXCEPTION 'FAIL: coins before the whole Today list was done';
    END IF;
    UPDATE public.todos SET done_at = now() WHERE id = t3;
    IF public.my_coins() <> 15 THEN
        RAISE EXCEPTION 'FAIL: finishing the Today list paid %, not 15', public.my_coins();
    END IF;
    RAISE NOTICE 'ok: finishing a Today list of 3 pays 15';

    -- ---------- Ticking deadlines ----------
    UPDATE public.deadlines SET done = true, done_at = now() WHERE id = '00000000-0000-4000-8000-00000000d001';
    IF public.my_coins() <> 25 THEN
        RAISE EXCEPTION 'FAIL: an on-time lab paid % in total, not 15 + 10', public.my_coins();
    END IF;
    UPDATE public.deadlines SET done = true, done_at = now() WHERE id = '00000000-0000-4000-8000-00000000d002';
    IF public.my_coins() <> 55 THEN
        RAISE EXCEPTION 'FAIL: a midterm ticked 5 days early should pay 25 + 5, total is %', public.my_coins();
    END IF;
    UPDATE public.deadlines SET done = true, done_at = now() WHERE id IN ('00000000-0000-4000-8000-00000000d003', '00000000-0000-4000-8000-00000000d004');
    IF public.my_coins() <> 55 THEN
        RAISE EXCEPTION 'FAIL: something saved today or a personal item paid coins';
    END IF;
    UPDATE public.deadlines SET done = false, done_at = NULL WHERE id = '00000000-0000-4000-8000-00000000d002';
    IF public.my_coins() <> 25 THEN
        RAISE EXCEPTION 'FAIL: unticking didn''t take the coins back';
    END IF;
    BEGIN
        INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES (a, 9999, 'welcome', 'cheat');
        RAISE EXCEPTION 'FAIL: the app could write its own coins';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: ticks pay, untick takes back, same-day and personal pay nothing, and the app can''t write coins';
    END;

    -- ---------- Quests and badges ----------
    SELECT count(*) INTO n FROM public.my_quests();
    IF n <> 3 THEN
        RAISE EXCEPTION 'FAIL: % quests this week, not 3', n;
    END IF;
    SELECT count(*) INTO n FROM public.sync_rewards();
    IF n < 1 OR NOT EXISTS (SELECT 1 FROM public.user_badges WHERE badge = 'first-course') THEN
        RAISE EXCEPTION 'FAIL: the first-course badge wasn''t earned';
    END IF;
    PERFORM public.sync_rewards();
    IF (SELECT count(*) FROM public.coin_ledger WHERE reason = 'welcome') <> 1 THEN
        RAISE EXCEPTION 'FAIL: the welcome coins paid twice';
    END IF;
    RAISE NOTICE 'ok: 3 quests a week, badges are earned once and pay once';

    -- ---------- Shop ----------
    balance := public.my_coins();
    BEGIN
        PERFORM public.buy_item('frame-orbit');
        RAISE EXCEPTION 'FAIL: bought something without enough coins';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.buy_item('title-unstoppable');
        RAISE EXCEPTION 'FAIL: bought an item without its badge';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    IF public.buy_item('title-locked-in') <> balance - 100 THEN
        RAISE EXCEPTION 'FAIL: buying didn''t take 100 coins';
    END IF;
    PERFORM public.buy_item('title-locked-in');
    IF public.my_coins() <> balance - 100 THEN
        RAISE EXCEPTION 'FAIL: buying twice charged twice';
    END IF;
    BEGIN
        PERFORM public.equip_item('frame', 'frame-ring');
        RAISE EXCEPTION 'FAIL: wore something not bought';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    PERFORM public.equip_item('title', 'title-locked-in');
    PERFORM public.pin_badges(ARRAY['first-course']);
    BEGIN
        PERFORM public.pin_badges(ARRAY['on-time-100']);
        RAISE EXCEPTION 'FAIL: pinned a badge not earned';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok: the shop checks coins, badges and ownership, and never charges twice';

    -- ---------- Stickers ----------
    INSERT INTO public.stickers (id) VALUES (a_sticker);
    INSERT INTO public.study_messages (conversation_id, sticker_id) VALUES (chat, a_sticker) RETURNING id INTO msg;
    IF (SELECT body FROM public.study_messages WHERE id = msg) <> 'Sticker'
       OR (SELECT content_kind FROM public.study_messages WHERE id = msg) <> 'sticker' THEN
        RAISE EXCEPTION 'FAIL: a sticker message didn''t get its plain line';
    END IF;
    BEGIN
        UPDATE public.study_messages SET body = 'changed' WHERE id = msg;
        RAISE EXCEPTION 'FAIL: a sticker was edited';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- Deadline cards
    INSERT INTO public.study_messages (conversation_id, content_kind, deadline_card)
    VALUES (chat, 'deadline', jsonb_build_object('course', 'TEST 995', 'title', 'Lab 1', 'date', '2026-12-10',
                                                  'time', '23:59', 'category', 'lab', 'weight', 5))
    RETURNING id INTO card;
    IF (SELECT body FROM public.study_messages WHERE id = card) NOT LIKE '📅 TEST 995 · Lab 1 · Thu, Dec 10' THEN
        RAISE EXCEPTION 'FAIL: the deadline card''s line is %', (SELECT body FROM public.study_messages WHERE id = card);
    END IF;
    BEGIN
        INSERT INTO public.study_messages (conversation_id, content_kind, deadline_card)
        VALUES (chat, 'deadline', '{"title": "x", "date": "soon", "category": "lab"}');
        RAISE EXCEPTION 'FAIL: a broken deadline card was sent';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO public.study_messages (conversation_id, content_kind) VALUES (chat, 'session');
        RAISE EXCEPTION 'FAIL: a session card was sent without planning a session';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    UPDATE public.study_messages SET deleted_at = now() WHERE id = card;
    IF (SELECT deadline_card FROM public.study_messages WHERE id = card) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: deleting a card kept its deadline';
    END IF;
    RAISE NOTICE 'ok: stickers and deadline cards are their own messages, checked, and can''t be edited';

    -- Study sessions
    msg := public.plan_study_session(chat, now() + interval '30 minutes', 'Cameron Library', 'Midterm review');
    SELECT session_id INTO session FROM public.study_messages WHERE id = msg;
    IF (SELECT body FROM public.study_messages WHERE id = msg) NOT LIKE '📍 Study session · % · Cameron Library' THEN
        RAISE EXCEPTION 'FAIL: the session card''s line is %', (SELECT body FROM public.study_messages WHERE id = msg);
    END IF;
    BEGIN
        PERFORM public.plan_study_session(chat, now() - interval '1 day', NULL, NULL);
        RAISE EXCEPTION 'FAIL: planned a session in the past';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- ---------- Bea sees it all ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    IF NOT EXISTS (SELECT 1 FROM public.stickers WHERE id = a_sticker) THEN
        RAISE EXCEPTION 'FAIL: Bea can''t see a sticker sent to her';
    END IF;
    BEGIN
        PERFORM (SELECT owner FROM public.stickers WHERE id = a_sticker);
        RAISE EXCEPTION 'FAIL: Bea can see who made a sticker';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: who made a sticker is never shown';
    END;
    -- Her chat's session card needs the session itself (20270105100000_see_planned_sessions.sql)
    IF NOT EXISTS (SELECT 1 FROM public.study_sessions WHERE id = session AND place = 'Cameron Library')
       OR NOT EXISTS (SELECT 1 FROM public.study_session_rsvps WHERE session_id = session AND user_id = a AND going) THEN
        RAISE EXCEPTION 'FAIL: Bea can''t see the session planned in her chat, or that Ada is going';
    END IF;
    INSERT INTO public.sticker_saves (sticker_id) VALUES (a_sticker);
    INSERT INTO public.study_message_reactions (message_id, sticker_id)
    VALUES ((SELECT id FROM public.study_messages WHERE content_kind = 'session' AND conversation_id = chat), a_sticker);
    PERFORM public.rsvp_study_session(session, true);
    IF (SELECT going FROM public.my_study_sessions((now() AT TIME ZONE 'America/Edmonton')::date - 1) WHERE id = session) <> 2 THEN
        RAISE EXCEPTION 'FAIL: the session doesn''t count 2 going';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.conversation_flair(chat) WHERE user_id = a AND title = 'title-locked-in') THEN
        RAISE EXCEPTION 'FAIL: Bea can''t see Ada''s title in their chat';
    END IF;
    RAISE NOTICE 'ok: Bea can save and react with Ada''s sticker, go to her session and see her title';

    -- ---------- Eve sees none of it ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM public.stickers WHERE id = a_sticker)
       OR EXISTS (SELECT 1 FROM public.study_sessions WHERE id = session)
       OR EXISTS (SELECT 1 FROM public.conversation_flair(chat))
       OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'stickers' AND name = a_sticker::text) THEN
        RAISE EXCEPTION 'FAIL: Eve can see a sticker, session or look from a chat she isn''t in';
    END IF;
    BEGIN
        INSERT INTO public.sticker_saves (sticker_id) VALUES (a_sticker);
        RAISE EXCEPTION 'FAIL: Eve saved a sticker she was never sent';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'ok: Eve can''t see or save Ada''s sticker, session or look';
    END;
    BEGIN
        PERFORM public.rsvp_study_session(session, true);
        RAISE EXCEPTION 'FAIL: Eve joined a session in a chat she isn''t in';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    INSERT INTO public.stickers (id) VALUES (e_sticker);
    BEGIN
        INSERT INTO public.study_messages (conversation_id, sticker_id) VALUES (chat, e_sticker);
        RAISE EXCEPTION 'FAIL: Eve sent into a chat she isn''t in';
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- ---------- Reporting a sticker hides it for the reporter ----------
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    PERFORM public.report_sticker(a_sticker, 'test report');
    IF EXISTS (SELECT 1 FROM public.my_sticker_tray() WHERE id = a_sticker) OR public.can_use_sticker(a_sticker) THEN
        RAISE EXCEPTION 'FAIL: a reported sticker stayed in the reporter''s tray';
    END IF;
    RAISE NOTICE 'ok: reporting a sticker takes it out of your tray';
END;
$$;

RESET ROLE;

-- ---------- Session reminders (as the Edge Function) ----------
INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
VALUES ('https://push.example/test-c2-b', '00000000-0000-4000-8000-0000000002b0', 'k', 'a');

DO $$
DECLARE
    n INT;
BEGIN
    IF public.in_quiet_hours(now()) THEN
        RAISE NOTICE 'skipped: session reminders, since it''s quiet hours right now';
        RETURN;
    END IF;
    SELECT count(*) INTO n FROM public.claim_due_notifications(now()) WHERE kind = 'session' AND user_id = '00000000-0000-4000-8000-0000000002b0';
    IF n <> 1 THEN
        RAISE EXCEPTION 'FAIL: % session reminders for Bea, not 1', n;
    END IF;
    SELECT count(*) INTO n FROM public.claim_due_notifications(now()) WHERE kind = 'session';
    IF n <> 0 THEN
        RAISE EXCEPTION 'FAIL: a session reminder went out twice';
    END IF;
    RAISE NOTICE 'ok: one session reminder an hour before, once';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
