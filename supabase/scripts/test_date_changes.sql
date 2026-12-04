-- Tests for classmate date changes: supabase/migrations/20261203190000_date_changes.sql, and the notification
-- for them in 20261203200000_date_change_notifications.sql.
--
-- How to run: after running both migrations, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_date_changes.sql`.
--
-- It adds a test course ("ZZTEST 201") to the library, shared by one test user and used by eight others, with
-- dates in March 2030, and then moves those dates around. Everything is in one transaction that is rolled back
-- at the end, so nothing is kept. Run the whole file at once; running only part of it may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

-- Test user 0 shares the course; 1 to 8 use it; 9 never does
INSERT INTO auth.users (id, email)
SELECT ('00000000-0000-4000-8000-0000000000f' || n)::uuid, 'test-date-changes-' || n || '@ualberta.ca'
FROM generate_series(0, 9) AS n;

INSERT INTO public.shared_syllabi (id, course, instructor, uploaded_by, deadlines) VALUES (
    '00000000-0000-4000-8000-00000000f200', 'ZZTEST 201', 'Test Prof', '00000000-0000-4000-8000-0000000000f0',
    '[{"title": "Assignment 3", "date": "2030-03-12", "category": "assignment"},
      {"title": "Midterm", "date": "2030-03-20", "category": "midterm"},
      {"title": "Lab 5", "date": "2030-03-14", "category": "lab"},
      {"title": "Not a day", "date": "soon", "category": "assignment"},
      {"title": "", "date": "2030-03-01", "category": "assignment"},
      "junk"]'::jsonb
);

-- Small helpers for this file only (they live in pg_temp, so they're gone with the session)
CREATE FUNCTION pg_temp.uid(n INT) RETURNS UUID LANGUAGE sql AS
$$ SELECT ('00000000-0000-4000-8000-0000000000f' || n)::uuid $$;

-- Pretend to be test user n. "true" makes it last until the end of the transaction, like SET LOCAL.
CREATE FUNCTION pg_temp.act_as(n INT) RETURNS void LANGUAGE sql AS
$$ SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated')::text, true) $$;

-- Test user n changes the day of one of their deadlines, the way the popup or a drag would
CREATE FUNCTION pg_temp.move(n INT, p_title TEXT, p_date DATE) RETURNS void LANGUAGE sql AS
$$ UPDATE public.deadlines SET date = p_date WHERE user_id = pg_temp.uid(n) AND title = p_title $$;

-- What test user n would be asked right now, e.g. "Assignment 3 2030-03-12>2030-03-19 x3"
CREATE FUNCTION pg_temp.asked(n INT, p_now TIMESTAMPTZ DEFAULT now()) RETURNS TEXT LANGUAGE sql AS $$
    SELECT coalesce(string_agg(d.title || ' ' || s.from_date || '>' || s.to_date || ' x' || s.movers, ', ' ORDER BY d.title), 'nothing')
    FROM public.date_suggestions_for(pg_temp.uid(n), p_now) s
    JOIN public.deadlines d ON d.id = s.deadline_id
$$;

CREATE FUNCTION pg_temp.expect(what TEXT, got TEXT, want TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF got IS DISTINCT FROM want THEN
        RAISE EXCEPTION 'FAIL: %: got "%", expected "%"', what, got, want;
    END IF;
END;
$$;

DO $$
DECLARE
    lib CONSTANT UUID := '00000000-0000-4000-8000-00000000f200';
    n INT;
    linked INT;
    a3 UUID;
BEGIN
    -- ---------- Adding the course from the library ----------
    FOR n IN 1..8 LOOP
        INSERT INTO public.deadlines (user_id, course, title, date, category, source_text) VALUES
            -- User 8 changed Assignment 3's day in the review popup before saving
            (pg_temp.uid(n), 'ZZTEST 201', 'Assignment 3', CASE WHEN n = 8 THEN DATE '2030-03-13' ELSE DATE '2030-03-12' END, 'assignment', 's'),
            (pg_temp.uid(n), 'ZZTEST 201', 'Midterm', '2030-03-20', 'midterm', 's'),
            (pg_temp.uid(n), 'ZZTEST 201', 'Lab 5', '2030-03-14', 'lab', 's'),
            (pg_temp.uid(n), 'ZZTEST 201', 'Not a day', '2030-03-02', 'assignment', 's');
        PERFORM pg_temp.act_as(n);
        PERFORM public.use_shared_syllabus(lib);
        linked := public.link_library_deadlines(lib);
        -- 3 each: Assignment 3, Midterm and Lab 5. User 8's Assignment 3 no longer matches.
        IF linked <> 3 - (n = 8)::int THEN
            RAISE EXCEPTION 'FAIL: user % linked % deadlines', n, linked;
        END IF;
    END LOOP;
    -- Using it a second time links nothing new
    IF public.link_library_deadlines(lib) <> 0 THEN RAISE EXCEPTION 'FAIL: linking twice linked again'; END IF;

    -- The person who shared it, and someone who never used it, don't take part
    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
    SELECT pg_temp.uid(u), 'ZZTEST 201', 'Assignment 3', '2030-03-12', 'assignment', 's' FROM (VALUES (0), (9)) AS t (u);
    PERFORM pg_temp.act_as(0);
    PERFORM public.use_shared_syllabus(lib);
    IF public.link_library_deadlines(lib) <> 0 THEN RAISE EXCEPTION 'FAIL: the uploader was linked'; END IF;
    PERFORM pg_temp.act_as(9);
    IF public.link_library_deadlines(lib) <> 0 THEN RAISE EXCEPTION 'FAIL: someone who never used the entry was linked'; END IF;
    RAISE NOTICE 'ok: only exact copies from "Use" are linked';

    -- They all added the course three days ago
    UPDATE public.deadline_links SET linked_at = now() - INTERVAL '3 days' WHERE library_id = lib;

    PERFORM pg_temp.expect('before anyone moves', pg_temp.asked(1), 'nothing');

    -- ---------- A move later needs 3 ----------
    PERFORM pg_temp.move(2, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.move(3, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.expect('2 moved later', pg_temp.asked(1), 'nothing');
    -- People who don't take part don't count, even on the same day
    PERFORM pg_temp.move(0, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.move(9, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.move(8, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.expect('2 moved later, plus 3 unlinked', pg_temp.asked(1), 'nothing');
    PERFORM pg_temp.move(4, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.expect('3 moved later', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    -- The movers themselves aren't asked anything
    PERFORM pg_temp.expect('a mover', pg_temp.asked(2), 'nothing');
    RAISE NOTICE 'ok: 3 classmates for a move later';

    -- ---------- Which moves count ----------
    -- Changed within a day of adding the course: setting up, not news
    UPDATE public.deadline_links SET linked_at = now() - INTERVAL '23 hours' WHERE user_id = pg_temp.uid(4);
    PERFORM pg_temp.expect('a move while setting up', pg_temp.asked(1), 'nothing');
    UPDATE public.deadline_links SET linked_at = now() - INTERVAL '3 days' WHERE user_id = pg_temp.uid(4);
    -- Moved after the old day had passed: catching up, not an extension
    UPDATE public.deadline_links SET moved_at = '2030-03-13 09:00 America/Edmonton'
    WHERE user_id = pg_temp.uid(4) AND title = 'Assignment 3';
    PERFORM pg_temp.expect('a move after the due day', pg_temp.asked(1), 'nothing');
    -- Moved on the due day itself still counts (an extension announced that morning)
    UPDATE public.deadline_links SET moved_at = '2030-03-12 23:00 America/Edmonton'
    WHERE user_id = pg_temp.uid(4) AND title = 'Assignment 3';
    PERFORM pg_temp.expect('a move on the due day', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    UPDATE public.deadline_links SET moved_at = now() WHERE user_id = pg_temp.uid(4) AND title = 'Assignment 3';
    RAISE NOTICE 'ok: setting-up and catching-up moves don''t count';

    -- ---------- Who is asked ----------
    -- Not once the new day has passed
    PERFORM pg_temp.expect('on the new day', pg_temp.asked(1, '2030-03-19 12:00 America/Edmonton'), 'Assignment 3 2030-03-12>2030-03-19 x3');
    PERFORM pg_temp.expect('after the new day', pg_temp.asked(1, '2030-03-20 00:30 America/Edmonton'), 'nothing');
    -- Not about something already done
    UPDATE public.deadlines SET done = TRUE WHERE user_id = pg_temp.uid(1) AND title = 'Assignment 3';
    PERFORM pg_temp.expect('done', pg_temp.asked(1), 'nothing');
    UPDATE public.deadlines SET done = FALSE WHERE user_id = pg_temp.uid(1) AND title = 'Assignment 3';
    -- Not someone who already moved theirs somewhere else, until they put it back
    PERFORM pg_temp.move(1, 'Assignment 3', '2030-03-10');
    PERFORM pg_temp.expect('moved my own', pg_temp.asked(1), 'nothing');
    PERFORM pg_temp.move(1, 'Assignment 3', '2030-03-12');
    PERFORM pg_temp.expect('put my own back', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    IF (SELECT moved_at FROM public.deadline_links WHERE user_id = pg_temp.uid(1) AND title = 'Assignment 3') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: putting a date back still counts as moved';
    END IF;
    RAISE NOTICE 'ok: only people still on the library''s day, with it still to do';

    -- ---------- Following a suggestion isn't another vote ----------
    PERFORM pg_temp.act_as(5);
    PERFORM pg_temp.expect('user 5 is asked', (SELECT count(*)::text FROM public.my_date_suggestions()), '1');
    SELECT d.id INTO a3 FROM public.deadlines d WHERE d.user_id = pg_temp.uid(5) AND d.title = 'Assignment 3';
    BEGIN
        PERFORM public.follow_date_change(a3, '2030-03-18');
        RAISE EXCEPTION 'FAIL: followed a day that was never suggested';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    PERFORM public.follow_date_change(a3, '2030-03-19');
    PERFORM pg_temp.expect('user 5 after Move mine', (SELECT date::text FROM public.deadlines WHERE id = a3), '2030-03-19');
    PERFORM pg_temp.expect('after one follower', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    -- Seeing the suggestion and then changing the day by hand is following too
    PERFORM pg_temp.act_as(6);
    PERFORM public.my_date_suggestions();
    PERFORM pg_temp.move(6, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.expect('after a second follower', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    RAISE NOTICE 'ok: followers aren''t counted as movers';

    -- ---------- Keep mine ----------
    PERFORM pg_temp.act_as(7);
    PERFORM public.my_date_suggestions();
    SELECT d.id INTO a3 FROM public.deadlines d WHERE d.user_id = pg_temp.uid(7) AND d.title = 'Assignment 3';
    PERFORM public.keep_my_date(a3, '2030-03-19');
    PERFORM pg_temp.expect('user 7 after Keep mine', pg_temp.asked(7), 'nothing');
    -- 3 movers, 1 against: not enough for a move later anymore
    PERFORM pg_temp.expect('after one Keep mine', pg_temp.asked(1), 'nothing');
    -- They change their mind and move it: no longer against, though not a new vote either
    PERFORM pg_temp.move(7, 'Assignment 3', '2030-03-19');
    PERFORM pg_temp.expect('after the keeper moved', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    -- Someone can't keep a deadline that isn't theirs
    PERFORM pg_temp.act_as(9);
    PERFORM public.keep_my_date((SELECT d.id FROM public.deadlines d WHERE d.user_id = pg_temp.uid(1) AND d.title = 'Assignment 3'), '2030-03-19');
    PERFORM pg_temp.expect('after a stranger''s Keep mine', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    RAISE NOTICE 'ok: Keep mine counts against until that person moves';

    -- A mover who puts theirs back isn't a mover anymore
    PERFORM pg_temp.move(2, 'Assignment 3', '2030-03-12');
    PERFORM pg_temp.expect('after a mover went back', pg_temp.asked(1), 'nothing');
    PERFORM pg_temp.move(2, 'Assignment 3', '2030-03-19');

    -- ---------- A move earlier needs 2, and split days say nothing ----------
    PERFORM pg_temp.move(2, 'Midterm', '2030-03-18');
    PERFORM pg_temp.expect('1 moved earlier', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    PERFORM pg_temp.move(3, 'Midterm', '2030-03-18');
    PERFORM pg_temp.expect('2 moved earlier', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3, Midterm 2030-03-20>2030-03-18 x2');
    -- A third classmate has it on another day (another section): 2 against 1 is a split
    PERFORM pg_temp.move(4, 'Midterm', '2030-03-17');
    PERFORM pg_temp.expect('2 on one day, 1 on another', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3');
    -- 4 against 1 isn't
    PERFORM pg_temp.move(5, 'Midterm', '2030-03-18');
    PERFORM pg_temp.move(6, 'Midterm', '2030-03-18');
    PERFORM pg_temp.expect('4 on one day, 1 on another', pg_temp.asked(1), 'Assignment 3 2030-03-12>2030-03-19 x3, Midterm 2030-03-20>2030-03-18 x4');
    RAISE NOTICE 'ok: 2 classmates for a move earlier, nothing when they''re split';

    -- ---------- Labs are by section: never suggested ----------
    PERFORM pg_temp.move(2, 'Lab 5', '2030-03-15');
    PERFORM pg_temp.move(3, 'Lab 5', '2030-03-15');
    PERFORM pg_temp.move(4, 'Lab 5', '2030-03-15');
    PERFORM pg_temp.move(5, 'Lab 5', '2030-03-15');
    IF pg_temp.asked(1) LIKE '%Lab 5%' THEN RAISE EXCEPTION 'FAIL: a lab was suggested'; END IF;
    RAISE NOTICE 'ok: labs are never suggested';

    -- ---------- Move mine when that day is already taken ----------
    PERFORM pg_temp.act_as(1);
    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
    VALUES (pg_temp.uid(1), 'ZZTEST 201', 'Assignment 3', '2030-03-19', 'assignment', 's');
    SELECT d.id INTO a3 FROM public.deadlines d WHERE d.user_id = pg_temp.uid(1) AND d.title = 'Assignment 3' AND d.date = '2030-03-12';
    BEGIN
        PERFORM public.follow_date_change(a3, '2030-03-19');
        RAISE EXCEPTION 'FAIL: moved onto a day that already has the same deadline';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'That''s already on your calendar%' THEN RAISE; END IF;
    END;
    DELETE FROM public.deadlines WHERE user_id = pg_temp.uid(1) AND title = 'Assignment 3' AND date = '2030-03-19';
    -- Deleting a deadline removes its link with it
    DELETE FROM public.deadlines WHERE id = a3;
    IF EXISTS (SELECT 1 FROM public.deadline_links WHERE deadline_id = a3) THEN
        RAISE EXCEPTION 'FAIL: a deleted deadline kept its link';
    END IF;
    RAISE NOTICE 'ok: Move mine refuses a duplicate, and links go with their deadline';

    -- ---------- Nobody can read the links or run the inner functions ----------
    IF has_table_privilege('authenticated', 'public.deadline_links', 'SELECT')
       OR has_table_privilege('authenticated', 'public.deadline_links', 'UPDATE')
       OR has_function_privilege('authenticated', 'public.date_suggestions_for(uuid, timestamptz)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.library_items(uuid)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.my_date_suggestions()', 'EXECUTE')
       OR has_function_privilege('anon', 'public.follow_date_change(uuid, date)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: app users can reach more than the four functions meant for them';
    END IF;
    RAISE NOTICE 'ok: only the app''s own functions are open';
END;
$$;

-- ---------------------------------------------------------------------------------------------------
-- A final exam date that classmates added
-- ---------------------------------------------------------------------------------------------------

-- What test user n would be asked about a final right now, e.g. "ZZTEST 201 2030-04-20 x3"
CREATE FUNCTION pg_temp.asked_final(n INT, p_now TIMESTAMPTZ DEFAULT now()) RETURNS TEXT LANGUAGE sql AS $$
    SELECT coalesce(string_agg(s.course || ' ' || s.to_date || ' x' || s.adders, ', ' ORDER BY s.to_date), 'nothing')
    FROM public.final_suggestions_for(pg_temp.uid(n), p_now) s
$$;

-- Test user n puts a final on their calendar. p_source null is typed in by hand; anything else is the sentence
-- an upload or a Canvas import came with.
CREATE FUNCTION pg_temp.add_final(n INT, p_date DATE, p_source TEXT DEFAULT NULL, p_title TEXT DEFAULT 'Final') RETURNS void LANGUAGE sql AS $$
    INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
    VALUES (pg_temp.uid(n), 'ZZTEST 201', p_title, p_date, 'final', p_source)
$$;

CREATE FUNCTION pg_temp.drop_final(n INT, p_date DATE) RETURNS void LANGUAGE sql AS
$$ DELETE FROM public.deadlines WHERE user_id = pg_temp.uid(n) AND category = 'final' AND date = p_date $$;

DO $$
DECLARE
    lib CONSTANT UUID := '00000000-0000-4000-8000-00000000f200';
    new_id UUID;
BEGIN
    PERFORM pg_temp.expect('before anyone adds a final', pg_temp.asked_final(1), 'nothing');

    -- ---------- 3 classmates who typed it in ----------
    PERFORM pg_temp.add_final(2, '2030-04-20');
    PERFORM pg_temp.add_final(3, '2030-04-20');
    PERFORM pg_temp.expect('2 added it', pg_temp.asked_final(1), 'nothing');
    -- A Canvas import, the person who shared the entry and someone who never used it don't count
    PERFORM pg_temp.add_final(4, '2030-04-20', 'Imported from Canvas');
    PERFORM pg_temp.add_final(0, '2030-04-20');
    PERFORM pg_temp.add_final(9, '2030-04-20');
    PERFORM pg_temp.expect('2 typed it in, 3 others have it', pg_temp.asked_final(1), 'nothing');
    PERFORM pg_temp.add_final(5, '2030-04-20');
    PERFORM pg_temp.expect('3 typed it in', pg_temp.asked_final(1), 'ZZTEST 201 2030-04-20 x3');
    -- Someone who already has a final isn't asked
    PERFORM pg_temp.expect('someone with a final', pg_temp.asked_final(2) || ' / ' || pg_temp.asked_final(4), 'nothing / nothing');
    RAISE NOTICE 'ok: 3 classmates who typed the final in, never Canvas';

    -- ---------- Which adds count ----------
    UPDATE public.deadline_links SET linked_at = now() - INTERVAL '23 hours' WHERE user_id = pg_temp.uid(5);
    PERFORM pg_temp.expect('added while setting up', pg_temp.asked_final(1), 'nothing');
    UPDATE public.deadline_links SET linked_at = now() - INTERVAL '3 days' WHERE user_id = pg_temp.uid(5);
    UPDATE public.deadlines SET created_at = '2030-04-21 09:00 America/Edmonton' WHERE user_id = pg_temp.uid(5) AND category = 'final';
    PERFORM pg_temp.expect('added after the exam day', pg_temp.asked_final(1), 'nothing');
    UPDATE public.deadlines SET created_at = now() WHERE user_id = pg_temp.uid(5) AND category = 'final';
    -- Two final exams in the course: we can't tell which is which
    PERFORM pg_temp.add_final(5, '2030-04-22', NULL, 'Final part 2');
    PERFORM pg_temp.expect('a classmate with two finals', pg_temp.asked_final(1), 'nothing');
    PERFORM pg_temp.drop_final(5, '2030-04-22');
    PERFORM pg_temp.expect('back to one final', pg_temp.asked_final(1), 'ZZTEST 201 2030-04-20 x3');
    -- A lab exam or a final project isn't the final: it's neither a second final nor a vote
    PERFORM pg_temp.add_final(5, '2030-04-08', NULL, 'Lab final');
    PERFORM pg_temp.expect('a classmate with a lab final too', pg_temp.asked_final(1), 'ZZTEST 201 2030-04-20 x3');
    PERFORM pg_temp.drop_final(5, '2030-04-08');
    UPDATE public.deadlines SET title = 'Final project' WHERE user_id = pg_temp.uid(5) AND category = 'final';
    PERFORM pg_temp.expect('one of the three is a final project', pg_temp.asked_final(1), 'nothing');
    UPDATE public.deadlines SET title = 'Final' WHERE user_id = pg_temp.uid(5) AND category = 'final';
    -- Having a final project doesn't stop me being asked about the exam
    PERFORM pg_temp.add_final(1, '2030-04-10', NULL, 'Final presentation');
    PERFORM pg_temp.expect('I have a final presentation', pg_temp.asked_final(1), 'ZZTEST 201 2030-04-20 x3');
    PERFORM pg_temp.drop_final(1, '2030-04-10');
    -- Someone from an earlier term (their library dates are more than 120 days back) is neither counted nor
    -- asked. Checked as of March 1, 2030.
    UPDATE public.deadline_links SET orig_date = orig_date - 200 WHERE user_id = pg_temp.uid(5);
    PERFORM pg_temp.expect('a voter from an earlier term', pg_temp.asked_final(1, '2030-03-01 12:00 America/Edmonton'), 'nothing');
    UPDATE public.deadline_links SET orig_date = orig_date + 200 WHERE user_id = pg_temp.uid(5);
    UPDATE public.deadline_links SET orig_date = orig_date - 200 WHERE user_id = pg_temp.uid(1);
    PERFORM pg_temp.expect('asked from an earlier term', pg_temp.asked_final(1, '2030-03-01 12:00 America/Edmonton'), 'nothing');
    UPDATE public.deadline_links SET orig_date = orig_date + 200 WHERE user_id = pg_temp.uid(1);
    PERFORM pg_temp.expect('back in this term', pg_temp.asked_final(1, '2030-03-01 12:00 America/Edmonton'), 'ZZTEST 201 2030-04-20 x3');
    -- I have a final of my own, wherever it came from: not asked
    PERFORM pg_temp.add_final(1, '2030-04-25', 'Imported from Canvas');
    PERFORM pg_temp.expect('I have a final already', pg_temp.asked_final(1), 'nothing');
    PERFORM pg_temp.drop_final(1, '2030-04-25');
    RAISE NOTICE 'ok: setting up, late adds and two finals don''t count';

    -- ---------- Split days ----------
    PERFORM pg_temp.add_final(6, '2030-04-22');
    PERFORM pg_temp.expect('3 on one day, 1 on another', pg_temp.asked_final(1), 'ZZTEST 201 2030-04-20 x3');
    PERFORM pg_temp.add_final(7, '2030-04-22');
    PERFORM pg_temp.expect('3 on one day, 2 on another', pg_temp.asked_final(1), 'nothing');
    PERFORM pg_temp.drop_final(6, '2030-04-22');
    PERFORM pg_temp.drop_final(7, '2030-04-22');
    RAISE NOTICE 'ok: nothing when classmates are split';

    -- ---------- Following isn't a vote ----------
    PERFORM pg_temp.act_as(7);
    PERFORM pg_temp.expect('user 7 is asked', (SELECT count(*)::text FROM public.my_final_suggestions()), '1');
    BEGIN
        PERFORM public.add_suggested_final(lib, '2030-04-22');
        RAISE EXCEPTION 'FAIL: added a final on a day that was never suggested';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    END;
    new_id := public.add_suggested_final(lib, '2030-04-20');
    PERFORM pg_temp.expect('what Add it made',
        (SELECT course || ' / ' || title || ' / ' || date || ' / ' || category || ' / ' || coalesce(source_text, 'no source')
         FROM public.deadlines WHERE id = new_id AND user_id = pg_temp.uid(7)),
        'ZZTEST 201 / Final exam / 2030-04-20 / final / no source');
    PERFORM pg_temp.expect('after one follower', pg_temp.asked_final(1), 'ZZTEST 201 2030-04-20 x3');
    -- Seeing the suggestion and then typing it in is following too
    PERFORM pg_temp.act_as(6);
    PERFORM public.my_final_suggestions();
    PERFORM pg_temp.add_final(6, '2030-04-20');
    PERFORM pg_temp.expect('after a second follower', pg_temp.asked_final(1), 'ZZTEST 201 2030-04-20 x3');
    RAISE NOTICE 'ok: followers aren''t counted';

    -- ---------- No thanks ----------
    PERFORM pg_temp.act_as(8);
    PERFORM public.skip_suggested_final(lib, '2030-04-20');
    PERFORM pg_temp.expect('user 8 after No thanks', pg_temp.asked_final(8), 'nothing');
    PERFORM pg_temp.expect('after one No thanks', pg_temp.asked_final(1), 'nothing');
    -- Someone who doesn't take part has no say
    PERFORM pg_temp.act_as(9);
    PERFORM public.skip_suggested_final(lib, '2030-04-20');
    IF EXISTS (SELECT 1 FROM public.final_asks WHERE user_id = pg_temp.uid(9)) THEN
        RAISE EXCEPTION 'FAIL: someone who never used the entry could say No thanks';
    END IF;
    -- User 8 finds out it's right and types it in: no longer against, and (never having been shown it) a vote
    PERFORM pg_temp.add_final(8, '2030-04-20');
    PERFORM pg_temp.expect('after the No thanks added it', pg_temp.asked_final(1), 'ZZTEST 201 2030-04-20 x4');
    RAISE NOTICE 'ok: No thanks counts against until that person adds it';

    PERFORM pg_temp.expect('on the exam day', pg_temp.asked_final(1, '2030-04-20 12:00 America/Edmonton'), 'ZZTEST 201 2030-04-20 x4');
    PERFORM pg_temp.expect('after the exam day', pg_temp.asked_final(1, '2030-04-21 00:30 America/Edmonton'), 'nothing');

    -- ---------- The notification ----------
    -- User 1 is asked about the midterm (moved earlier by 4) and the final (added by 4). No notifications
    -- without a subscription.
    IF EXISTS (SELECT 1 FROM public.pending_date_changes('2030-03-01 10:00 America/Edmonton') WHERE user_id = pg_temp.uid(1)) THEN
        RAISE EXCEPTION 'FAIL: a date change is pending for someone with notifications off';
    END IF;
    INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
    VALUES ('https://push.example.com/test-date-changes', pg_temp.uid(1), 'k', 'a');
    PERFORM pg_temp.expect('pending for user 1',
        (SELECT string_agg(kind || ' ' || coalesce(title, '-') || ' ' || coalesce(from_date::text, '-') || '>' || to_date || ' x' || classmates, ', ' ORDER BY to_date)
         FROM public.pending_date_changes('2030-03-01 10:00 America/Edmonton') WHERE user_id = pg_temp.uid(1)),
        'move Midterm 2030-03-20>2030-03-18 x4, final - ->2030-04-20 x4');
    -- Only looked for every 15 minutes, never in quiet hours, and under the "Deadline reminders" switch
    IF EXISTS (SELECT 1 FROM public.pending_date_changes('2030-03-01 10:07 America/Edmonton') WHERE user_id = pg_temp.uid(1))
       OR EXISTS (SELECT 1 FROM public.pending_date_changes('2030-03-01 23:30 America/Edmonton') WHERE user_id = pg_temp.uid(1)) THEN
        RAISE EXCEPTION 'FAIL: a date change is pending off the quarter hour or in quiet hours';
    END IF;
    INSERT INTO public.notification_settings (user_id, deadlines) VALUES (pg_temp.uid(1), FALSE);
    IF EXISTS (SELECT 1 FROM public.pending_date_changes('2030-03-01 10:00 America/Edmonton') WHERE user_id = pg_temp.uid(1)) THEN
        RAISE EXCEPTION 'FAIL: a date change is pending with deadline reminders off';
    END IF;
    DELETE FROM public.notification_settings WHERE user_id = pg_temp.uid(1);

    -- Claimed as one notification, once
    IF NOT public.notifications_waiting('2030-03-01 10:00 America/Edmonton') THEN
        RAISE EXCEPTION 'FAIL: the cron check doesn''t see the date change';
    END IF;
    PERFORM pg_temp.expect('claimed for user 1',
        (SELECT count(*) || ' row, ' || jsonb_array_length(min(data::text)::jsonb->'changes') || ' changes, first is ' || (min(data::text)::jsonb->'changes'->0->>'course') || ' ' || (min(data::text)::jsonb->'changes'->0->>'title')
         FROM public.claim_due_notifications('2030-03-01 10:00 America/Edmonton') WHERE user_id = pg_temp.uid(1) AND kind = 'date_change'),
        '1 row, 2 changes, first is ZZTEST 201 Midterm');
    IF EXISTS (SELECT 1 FROM public.claim_due_notifications('2030-03-01 10:15 America/Edmonton') WHERE user_id = pg_temp.uid(1) AND kind = 'date_change') THEN
        RAISE EXCEPTION 'FAIL: the same date change was sent twice';
    END IF;
    -- A new suggestion later is a new notification: the final goes away (I add one) and nothing is resent
    PERFORM pg_temp.add_final(1, '2030-04-20');
    IF EXISTS (SELECT 1 FROM public.pending_date_changes('2030-03-01 10:30 America/Edmonton') WHERE user_id = pg_temp.uid(1)) THEN
        RAISE EXCEPTION 'FAIL: an answered or already sent date change is pending again';
    END IF;
    RAISE NOTICE 'ok: one notification per suggestion, several together';

    IF has_table_privilege('authenticated', 'public.final_asks', 'SELECT')
       OR has_function_privilege('authenticated', 'public.final_suggestions_for(uuid, timestamptz)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.pending_date_changes(timestamptz)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.add_suggested_final(uuid, date)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: app users can reach more than the functions meant for them';
    END IF;
    RAISE NOTICE 'ok: only the app''s own functions are open';
END;
$$;

ROLLBACK;

SELECT 'ALL TESTS PASSED' AS result;
