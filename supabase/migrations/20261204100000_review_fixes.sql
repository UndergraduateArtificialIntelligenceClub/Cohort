-- Fixes from a review of the whole app before launch. Each one is a case where Cohort could have shown a
-- student something wrong, or shown someone more than it promises to.
-- Run after 20261203200000_date_change_notifications.sql. Safe to run twice. It can be run before or after the
-- frontend that goes with it. After running it, redeploy the send-notifications Edge Function.
--
--   Exam poll        "Results only from 5 answers" counted answers, not people, when it fell back to everyone at
--                    the U of A that week. One person answering about five exams could then read the only
--                    other person's answer. It now needs 5 different people.
--   Final projects   A "Final project" saved as a final got "How cooked are you? ... is over" at 5pm on its due
--                    day. The nudge now only goes out for an exam you sit (is_sat_exam; same rule as
--                    isSatExam() in frontend/src/lib/examPoll.ts).
--   Term wrapped     "You survived N deadlines" could go out the day after the last assignment, two weeks before
--                    finals that just weren't on the calendar. With no final exam on the calendar it now waits
--                    for the 25th of the term's last month (same rule as wrappedTerm() in lib/wrapped.ts).
--   Course library   Last term's entry for a course and prof went on owning it: this term's first upload was
--                    counted as "using" an entry the library no longer lists, so the course never appeared.
--                    An entry whose dates have all passed is now replaced. An entry's course can no longer be
--                    changed after sharing, and an entry can't be bigger than any real syllabus.
--   Date changes     Three holes that could turn people following a suggestion into votes for it, or a guess
--                    into "the final": a notification now counts as having been shown the suggestion; a date
--                    set while setting up never becomes a vote later; and a typed-in final only counts when
--                    it's named an exam ("Final demo" and "Final submission" aren't one).
--   created_at       The app could write a deadline's created_at, which the rules above trust for "added more
--                    than a day after the course". The database now always sets it.
--   Many at once     The sender asked for everything due as rows, and the API hands back at most 1,000 rows:
--                    past that, people were marked as notified and never were. It's now one JSON value.

-- ---------------------------------------------------------------------------------------------------
-- Exam poll: 5 people, not 5 answers
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.exam_poll_results(p_kind TEXT, p_course TEXT, p_category TEXT, p_date DATE)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH answers AS (
        SELECT a AS answer FROM generate_series(1, 5) AS a
    ), class AS (
        SELECT v.answer, count(*) AS n
        FROM public.cooked_votes v
        WHERE v.kind = p_kind AND v.course = p_course AND v.category = p_category AND v.exam_date = p_date
        GROUP BY v.answer
    ), campus AS (
        SELECT v.answer, count(*) AS n
        FROM public.cooked_votes v
        -- The same week on the calendar grid, which starts on Sunday
        WHERE v.kind = p_kind
          AND v.exam_date >= p_date - extract(DOW FROM p_date)::int
          AND v.exam_date < p_date - extract(DOW FROM p_date)::int + 7
        GROUP BY v.answer
    ), totals AS (
        SELECT (SELECT coalesce(sum(n), 0) FROM class)::int AS class_total,
               (SELECT coalesce(sum(n), 0) FROM campus)::int AS campus_total,
               -- People, not answers: one person who answered about five exams is still one person
               (SELECT count(DISTINCT v.user_id) FROM public.cooked_votes v
                WHERE v.kind = p_kind
                  AND v.exam_date >= p_date - extract(DOW FROM p_date)::int
                  AND v.exam_date < p_date - extract(DOW FROM p_date)::int + 7)::int AS campus_people
    )
    SELECT CASE
        WHEN t.class_total >= 5 THEN jsonb_build_object(
            'scope', 'class', 'total', t.class_total,
            'counts', (SELECT jsonb_agg(coalesce(c.n, 0) ORDER BY a.answer)
                       FROM answers a LEFT JOIN class c ON c.answer = a.answer))
        WHEN t.campus_people >= 5 THEN jsonb_build_object(
            'scope', 'campus', 'total', t.campus_total,
            'counts', (SELECT jsonb_agg(coalesce(c.n, 0) ORDER BY a.answer)
                       FROM answers a LEFT JOIN campus c ON c.answer = a.answer))
        ELSE jsonb_build_object('scope', 'none', 'total', t.class_total)
    END
    FROM totals t;
$$;


-- ---------------------------------------------------------------------------------------------------
-- Which finals and midterms are exams you sit
-- ---------------------------------------------------------------------------------------------------

-- A midterm or final you write in a room, as far as we can tell: not named like coursework ("Final project",
-- "Midterm report"), and not due late at night, which means it's handed in. Same as isSatExam() in
-- frontend/src/lib/examPoll.ts and isExam() in the Edge Function's compose.ts: change them together.
CREATE OR REPLACE FUNCTION public.is_sat_exam(p_category TEXT, p_title TEXT, p_time TIME)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT p_category IN ('midterm', 'final')
       AND p_title !~* '\m(project|presentation|paper|report|essay|assignment|draft|demo|portfolio|poster|reflection|submission|deliverable|review|practice|mock)s?\M'
       AND (p_time IS NULL OR p_time < TIME '22:00');
$$;

-- Same as in 20261203160000_ready_poll.sql, except only for exams you sit
CREATE OR REPLACE FUNCTION public.pending_cooked_asks(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, deadline_id UUID, course TEXT, title TEXT, due DATE, category TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT d.user_id, d.id, d.course, d.title, d.date, d.category
    FROM public.deadlines d
    CROSS JOIN (SELECT (p_now AT TIME ZONE 'America/Edmonton') AS local) c
    WHERE NOT public.in_quiet_hours(p_now)
      AND NOT d.personal
      AND public.is_sat_exam(d.category, d.title, d.time)
      AND d.date BETWEEN c.local::date - 1 AND c.local::date
      AND c.local >= greatest(d.date + TIME '17:00', d.date + coalesce(d.time, TIME '14:00') + INTERVAL '3 hours')
      AND c.local < d.date + 1 + TIME '12:00'
      AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
      AND coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = d.user_id), TRUE)
      AND NOT EXISTS (
          SELECT 1 FROM public.cooked_votes v
          WHERE v.user_id = d.user_id AND v.kind = 'cooked' AND v.course = public.normalize_course(d.course)
            AND v.category = d.category AND v.exam_date = d.date
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.deadline_reminders_sent r
          WHERE r.deadline_id = d.id AND r.kind = 'cooked' AND r.due_date = d.date
      );
$$;


-- Same as in 20261203150000_more_notifications.sql, except it waits for the end of exams when no final exam
-- is on the calendar
CREATE OR REPLACE FUNCTION public.pending_wrapped(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, term_key TEXT, label TEXT, survived INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH clock AS (
        SELECT (p_now AT TIME ZONE 'America/Edmonton')::date AS today,
               extract(HOUR FROM p_now AT TIME ZONE 'America/Edmonton')::int AS hour
    ), term AS (
        SELECT c.today, t.key, t.label, t.first_day, t.last_day
        FROM clock c
        CROSS JOIN LATERAL public.term_of(c.today - 7) t
        WHERE c.hour BETWEEN 10 AND 13
          AND c.today >= make_date(extract(YEAR FROM t.last_day)::int, extract(MONTH FROM t.last_day)::int, 8)
    )
    SELECT d.user_id, term.key, term.label, count(*)::int
    FROM public.deadlines d
    JOIN term ON d.date BETWEEN term.first_day AND term.last_day
    WHERE NOT d.personal
      AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
      AND coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = d.user_id), TRUE)
      AND NOT EXISTS (
          SELECT 1 FROM public.notices_sent n
          WHERE n.user_id = d.user_id AND n.kind = 'wrapped' AND n.key = term.key
      )
    GROUP BY d.user_id, term.key, term.label, term.today, term.last_day
    HAVING count(*) >= 5 AND max(d.date) < term.today
       -- No final exam on the calendar: it's probably just not added, so wait until exams are over
       AND (bool_or(public.is_final_exam(d.category, d.title))
            OR term.today >= make_date(extract(YEAR FROM term.last_day)::int, extract(MONTH FROM term.last_day)::int, 25));
$$;


-- ---------------------------------------------------------------------------------------------------
-- Course library
-- ---------------------------------------------------------------------------------------------------

-- The app never renames an entry (sharing goes through share_syllabus), and renaming one would point everyone
-- who used it at another course
REVOKE UPDATE (course) ON public.shared_syllabi FROM authenticated;

-- 200 deadlines is the most an entry can have; with their sentences that's well under this
ALTER TABLE public.shared_syllabi DROP CONSTRAINT IF EXISTS shared_syllabi_size_check;
ALTER TABLE public.shared_syllabi ADD CONSTRAINT shared_syllabi_size_check
    CHECK (pg_column_size(deadlines) <= 400000) NOT VALID;

-- Same as in 20261130120000_library_one_per_prof.sql, except entries whose dates have all passed are replaced
CREATE OR REPLACE FUNCTION public.share_syllabus(p_course TEXT, p_instructor TEXT, p_deadlines JSONB)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    v_course TEXT := public.normalize_course(p_course);
    v_instructor TEXT := nullif(left(btrim(p_instructor), 100), '');
    match UUID;
    today DATE := (now() AT TIME ZONE 'America/Edmonton')::date;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    -- An entry whose last date has passed is last term's (or an old syllabus). The library doesn't list it, so
    -- it must not go on owning this course and prof: this term's first upload would be counted as "using" an
    -- entry nobody can see, and the course would be missing from the library all term. Removed, not updated, so
    -- last term's classmates (and their date-change links) don't carry over to a new class.
    DELETE FROM public.shared_syllabi s
    WHERE s.course = v_course AND s.last_deadline < today
      AND (s.uploaded_by = me
           OR public.normalize_instructor(s.instructor) = public.normalize_instructor(v_instructor));

    -- Twice at most: if someone else shares the same course and prof between our check and our insert,
    -- the unique index refuses ours and the second round finds theirs.
    FOR attempt IN 1..2 LOOP
        SELECT id INTO match
        FROM public.shared_syllabi
        WHERE course = v_course
          AND public.normalize_instructor(instructor) = public.normalize_instructor(v_instructor)
          AND uploaded_by <> me;

        IF match IS NOT NULL THEN
            -- Your earlier copy of this course (another prof's section) would be out of date now
            DELETE FROM public.shared_syllabi WHERE course = v_course AND uploaded_by = me;
            PERFORM public.use_shared_syllabus(match);
            RETURN 'used';
        END IF;

        BEGIN
            -- The CHECKs on the table still apply here: normalized course, 1 to 200 deadlines, and so on
            INSERT INTO public.shared_syllabi (course, instructor, deadlines, uploaded_by)
            VALUES (v_course, v_instructor, p_deadlines, me)
            ON CONFLICT (course, uploaded_by) DO UPDATE
            SET instructor = EXCLUDED.instructor, deadlines = EXCLUDED.deadlines;
            RETURN 'shared';
        EXCEPTION WHEN unique_violation THEN
            NULL;
        END;
    END LOOP;

    RAISE EXCEPTION 'Couldn''t share %, try again.', v_course;
END;
$$;


-- ---------------------------------------------------------------------------------------------------
-- Classmate date changes
-- ---------------------------------------------------------------------------------------------------

-- The day a copy was on when its first 24 hours ended. Null if it was never moved while setting up.
ALTER TABLE public.deadline_links ADD COLUMN IF NOT EXISTS setup_date DATE;

CREATE OR REPLACE FUNCTION public.deadline_links_on_move()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.deadline_links l
    SET moved_at = CASE WHEN NEW.date = l.orig_date THEN NULL ELSE now() END,
        -- Where it sat when its first day ended. Touching the date again later mustn't turn that into a vote.
        setup_date = CASE WHEN now() < l.linked_at + INTERVAL '24 hours' THEN NEW.date ELSE l.setup_date END,
        followed_date = CASE WHEN NEW.date = l.seen_date AND NEW.date <> l.orig_date THEN NEW.date ELSE NULL END
    WHERE l.deadline_id = NEW.id;
    RETURN NULL;
END;
$$;


CREATE OR REPLACE FUNCTION public.date_suggestions_for(p_user UUID, p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (deadline_id UUID, from_date DATE, to_date DATE, movers INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH mine AS (
        -- My linked deadlines that are still on the library's day
        SELECT l.deadline_id, l.library_id, l.title, l.orig_date, l.kept_date
        FROM public.deadline_links l
        JOIN public.deadlines d ON d.id = l.deadline_id
        JOIN public.shared_syllabi s ON s.id = l.library_id
        WHERE l.user_id = p_user
          AND d.user_id = p_user
          AND d.date = l.orig_date
          AND NOT d.done
          AND NOT d.personal
          AND d.category <> 'lab'
          -- Still the same course (the row wasn't turned into something else)
          AND public.normalize_course(d.course) = s.course
    ), others AS (
        -- Everyone else's copy of the same items, with the day it's on now
        SELECT m.deadline_id AS mine_id, o.user_id, o.orig_date, o.linked_at, o.moved_at, o.followed_date,
               o.kept_date, o.setup_date, d.date AS now_date
        FROM mine m
        JOIN public.deadline_links o
          ON o.library_id = m.library_id AND o.title = m.title AND o.orig_date = m.orig_date
         AND o.user_id <> p_user
        JOIN public.deadlines d ON d.id = o.deadline_id AND d.user_id = o.user_id
        WHERE NOT d.personal
    ), votes AS (
        -- The moves that count (see "Which moves count")
        SELECT o.mine_id, o.user_id, o.now_date AS to_date
        FROM others o
        WHERE o.now_date <> o.orig_date
          AND o.moved_at IS NOT NULL
          AND o.moved_at >= o.linked_at + INTERVAL '24 hours'
          AND (o.moved_at AT TIME ZONE 'America/Edmonton')::date <= least(o.orig_date, o.now_date)
          AND o.followed_date IS DISTINCT FROM o.now_date
          -- Still where they put it while setting up, however often it was touched since
          AND o.setup_date IS DISTINCT FROM o.now_date
    ), tally AS (
        SELECT v.mine_id, v.to_date, count(DISTINCT v.user_id)::int AS movers
        FROM votes v
        GROUP BY v.mine_id, v.to_date
    ), totals AS (
        SELECT v.mine_id, count(DISTINCT v.user_id)::int AS all_movers
        FROM votes v
        GROUP BY v.mine_id
    ), against AS (
        -- "Keep mine", from people who are still not on that day
        SELECT o.mine_id, o.kept_date, count(DISTINCT o.user_id)::int AS keepers
        FROM others o
        WHERE o.kept_date IS NOT NULL AND o.now_date <> o.kept_date
        GROUP BY o.mine_id, o.kept_date
    )
    SELECT m.deadline_id, m.orig_date, t.to_date, t.movers
    FROM mine m
    JOIN tally t ON t.mine_id = m.deadline_id
    JOIN totals a ON a.mine_id = m.deadline_id
    LEFT JOIN against k ON k.mine_id = m.deadline_id AND k.kept_date = t.to_date
    WHERE t.to_date >= (p_now AT TIME ZONE 'America/Edmonton')::date
      -- I already said no to this one
      AND m.kept_date IS DISTINCT FROM t.to_date
      AND t.movers - coalesce(k.keepers, 0) >= CASE WHEN t.to_date < m.orig_date THEN 2 ELSE 3 END
      -- Classmates split between days: say nothing
      AND (a.all_movers - t.movers) * 3 <= t.movers;
$$;


-- A final someone typed in only counts toward "the final is on April 20" when its name says exam, or is just
-- "Final". "Final demo", "Final submission" and "Final portfolio" are finals of a kind, but three of those must
-- never become an exam date on everyone's calendar. (is_final_exam stays the looser rule for "already has one".)
CREATE OR REPLACE FUNCTION public.is_named_final_exam(p_title TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT p_title ~* '\m(exam|examination)\M' OR p_title ~* '^\W*(the\s+)?finals?\W*$';
$$;

CREATE OR REPLACE FUNCTION public.final_suggestions_for(p_user UUID, p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (library_id UUID, course TEXT, to_date DATE, adders INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH mine AS (
        -- The library entries I take part in this term, where I have no final exam in the course
        SELECT DISTINCT l.library_id, s.course
        FROM public.deadline_links l
        JOIN public.shared_syllabi s ON s.id = l.library_id
        WHERE l.user_id = p_user
          AND l.orig_date >= (p_now AT TIME ZONE 'America/Edmonton')::date - 120
          AND NOT EXISTS (
              SELECT 1 FROM public.deadlines f
              WHERE f.user_id = p_user AND NOT f.personal AND public.is_final_exam(f.category, f.title)
                AND public.normalize_course(f.course) = s.course
          )
    ), classmates AS (
        -- Everyone else who takes part in them, and when they added the course
        SELECT m.library_id, m.course, o.user_id, min(o.linked_at) AS joined
        FROM mine m
        JOIN public.deadline_links o ON o.library_id = m.library_id AND o.user_id <> p_user
        WHERE o.orig_date >= (p_now AT TIME ZONE 'America/Edmonton')::date - 120
        GROUP BY m.library_id, m.course, o.user_id
    ), finals AS (
        -- Each classmate's final exam in the course, when they have exactly one
        SELECT c.library_id, c.user_id, c.joined,
               min(f.date) AS final_date, min(f.created_at) AS added_at,
               -- Typed in on the calendar: no syllabus sentence behind it, and not a copy from the library
               bool_and(f.source_text IS NULL AND public.is_named_final_exam(f.title) AND NOT EXISTS (
                   SELECT 1 FROM public.deadline_links x WHERE x.deadline_id = f.id
               )) AS by_hand
        FROM classmates c
        JOIN public.deadlines f
          ON f.user_id = c.user_id AND NOT f.personal AND public.is_final_exam(f.category, f.title)
         AND public.normalize_course(f.course) = c.course
        GROUP BY c.library_id, c.user_id, c.joined
        HAVING count(*) = 1
    ), votes AS (
        SELECT f.library_id, f.user_id, f.final_date AS to_date
        FROM finals f
        LEFT JOIN public.final_asks a ON a.user_id = f.user_id AND a.library_id = f.library_id
        WHERE f.by_hand
          AND f.added_at >= f.joined + INTERVAL '24 hours'
          AND (f.added_at AT TIME ZONE 'America/Edmonton')::date <= f.final_date
          -- Added after being shown this very day: following, not a vote
          AND NOT coalesce(a.seen_date = f.final_date AND f.added_at >= a.seen_at, FALSE)
    ), tally AS (
        SELECT v.library_id, v.to_date, count(*)::int AS adders FROM votes v GROUP BY v.library_id, v.to_date
    ), totals AS (
        SELECT v.library_id, count(*)::int AS all_adders FROM votes v GROUP BY v.library_id
    ), against AS (
        -- "No thanks", from classmates who still don't have a final on that day
        SELECT c.library_id, a.kept_date, count(*)::int AS keepers
        FROM classmates c
        JOIN public.final_asks a ON a.user_id = c.user_id AND a.library_id = c.library_id
        WHERE a.kept_date IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM public.deadlines f
              WHERE f.user_id = c.user_id AND NOT f.personal AND public.is_final_exam(f.category, f.title)
                AND public.normalize_course(f.course) = c.course AND f.date = a.kept_date
          )
        GROUP BY c.library_id, a.kept_date
    )
    SELECT m.library_id, m.course, t.to_date, t.adders
    FROM mine m
    JOIN tally t ON t.library_id = m.library_id
    JOIN totals a ON a.library_id = m.library_id
    LEFT JOIN against k ON k.library_id = m.library_id AND k.kept_date = t.to_date
    LEFT JOIN public.final_asks me ON me.user_id = p_user AND me.library_id = m.library_id
    WHERE t.to_date >= (p_now AT TIME ZONE 'America/Edmonton')::date
      AND me.kept_date IS DISTINCT FROM t.to_date
      AND t.adders - coalesce(k.keepers, 0) >= 3
      AND (a.all_adders - t.adders) * 3 <= t.adders;
$$;


-- ---------------------------------------------------------------------------------------------------
-- The date-change notification counts as "shown"
-- ---------------------------------------------------------------------------------------------------

-- Returns two more columns than before (which deadline, which library entry), so it's dropped first
DROP FUNCTION IF EXISTS public.pending_date_changes(TIMESTAMPTZ);
CREATE OR REPLACE FUNCTION public.pending_date_changes(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, key TEXT, kind TEXT, course TEXT, title TEXT, from_date DATE, to_date DATE, classmates INT,
               deadline_id UUID, library_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH people AS (
        -- Only people who take part, have notifications on, and want deadline reminders
        SELECT DISTINCT l.user_id
        FROM public.deadline_links l
        WHERE NOT public.in_quiet_hours(p_now)
          AND extract(MINUTE FROM p_now AT TIME ZONE 'America/Edmonton')::int % 15 = 0
          AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = l.user_id)
          AND coalesce((SELECT s.deadlines FROM public.notification_settings s WHERE s.user_id = l.user_id), TRUE)
    ), found AS (
        SELECT p.user_id, md5('move:' || s.deadline_id || ':' || s.to_date) AS key, 'move'::text AS kind,
               public.normalize_course(d.course) AS course, d.title, s.from_date, s.to_date, s.movers AS classmates,
               s.deadline_id, NULL::uuid AS library_id
        FROM people p
        CROSS JOIN LATERAL public.date_suggestions_for(p.user_id, p_now) s
        JOIN public.deadlines d ON d.id = s.deadline_id
        UNION ALL
        SELECT p.user_id, md5('final:' || f.library_id || ':' || f.to_date), 'final'::text,
               f.course, NULL::text, NULL::date, f.to_date, f.adders, NULL::uuid, f.library_id
        FROM people p
        CROSS JOIN LATERAL public.final_suggestions_for(p.user_id, p_now) f
    )
    SELECT f.user_id, f.key, f.kind, f.course, f.title, f.from_date, f.to_date, f.classmates, f.deadline_id, f.library_id
    FROM found f
    WHERE NOT EXISTS (
        SELECT 1 FROM public.notices_sent n
        WHERE n.user_id = f.user_id AND n.kind = 'date_change' AND n.key = f.key
    );
$$;


CREATE OR REPLACE FUNCTION public.claim_due_notifications(p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, kind TEXT, data JSONB, badge INT, subscriptions JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    -- Two runs at once (a slow one and the next minute's) would otherwise both send the same things
    PERFORM pg_advisory_xact_lock(hashtext('cohort:claim_due_notifications'));

    -- The INSERTs run even though nothing below reads them, so everything returned is marked as sent
    RETURN QUERY
    WITH due_chats AS (
        SELECT * FROM public.pending_study_buddy_alerts(p_now)
    ), due_reminders AS (
        SELECT * FROM public.pending_deadline_reminders(p_now)
    ), due_weeks AS (
        SELECT * FROM public.pending_week_summaries(p_now)
    ), due_cooked AS (
        SELECT * FROM public.pending_cooked_asks(p_now)
    ), due_wrapped AS (
        SELECT * FROM public.pending_wrapped(p_now)
    ), due_today AS (
        SELECT * FROM public.pending_due_today(p_now)
    ), due_terms AS (
        SELECT * FROM public.pending_new_term(p_now)
    ), due_changes AS (
        SELECT * FROM public.pending_date_changes(p_now)
    ), mark_chats AS (
        INSERT INTO public.study_buddy_alerts (match_id, user_id, alerted_at)
        SELECT c.match_id, c.user_id, p_now FROM due_chats c
        ON CONFLICT ON CONSTRAINT study_buddy_alerts_pkey DO UPDATE SET alerted_at = EXCLUDED.alerted_at
    ), mark_reminders AS (
        INSERT INTO public.deadline_reminders_sent (deadline_id, kind, due_date, sent_at)
        SELECT r.deadline_id, r.kind, r.due, p_now FROM due_reminders r
        UNION ALL
        SELECT k.deadline_id, 'cooked', k.due, p_now FROM due_cooked k
        UNION ALL
        SELECT t.deadline_id, 'due_today', t.due, p_now FROM due_today t
        ON CONFLICT DO NOTHING
    ), mark_notices AS (
        INSERT INTO public.notices_sent (user_id, kind, key, sent_at)
        SELECT w.user_id, 'week', w.week_start::text, p_now FROM due_weeks w
        UNION ALL
        SELECT x.user_id, 'wrapped', x.term_key, p_now FROM due_wrapped x
        UNION ALL
        SELECT n.user_id, 'new_term', n.term_key, p_now FROM due_terms n
        UNION ALL
        SELECT g.user_id, 'date_change', g.key, p_now FROM due_changes g
        ON CONFLICT DO NOTHING
    ), seen_moves AS (
        -- A notification counts as having been shown the suggestion, exactly like the card on the calendar:
        -- someone who then changes the date by hand is following it, not adding a vote
        UPDATE public.deadline_links l
        SET seen_date = g.to_date
        FROM due_changes g
        WHERE g.kind = 'move' AND l.deadline_id = g.deadline_id AND l.seen_date IS DISTINCT FROM g.to_date
    ), seen_finals AS (
        INSERT INTO public.final_asks AS a (user_id, library_id, seen_date, seen_at)
        SELECT g.user_id, g.library_id, g.to_date, p_now FROM due_changes g WHERE g.kind = 'final'
        ON CONFLICT ON CONSTRAINT final_asks_pkey DO UPDATE
        SET seen_date = EXCLUDED.seen_date,
            seen_at = CASE WHEN a.seen_date IS DISTINCT FROM EXCLUDED.seen_date THEN EXCLUDED.seen_at ELSE a.seen_at END
    ), items AS (
        SELECT c.user_id, 'study_buddy'::text AS kind,
               jsonb_build_object(
                   'match_id', c.match_id, 'course', c.course,
                   'partner_name', c.partner_name, 'new_match', c.new_match
               ) AS data
        FROM due_chats c
        UNION ALL
        SELECT r.user_id, 'deadlines'::text,
               jsonb_build_object(
                   'tomorrow', coalesce(jsonb_agg(
                       jsonb_build_object('course', r.course, 'title', r.title, 'date', r.due, 'time', r.due_time,
                                          'category', r.category, 'weight', r.weight)
                       ORDER BY r.due_time NULLS LAST, r.course, r.title) FILTER (WHERE r.kind = 'day_before'), '[]'::jsonb),
                   'heads_up', coalesce(jsonb_agg(
                       jsonb_build_object('course', r.course, 'title', r.title, 'date', r.due, 'time', r.due_time,
                                          'category', r.category, 'weight', r.weight)
                       ORDER BY r.due_time NULLS LAST, r.course, r.title) FILTER (WHERE r.kind = 'heads_up'), '[]'::jsonb)
               )
        FROM due_reminders r
        GROUP BY r.user_id
        UNION ALL
        SELECT w.user_id, 'week'::text, w.data
        FROM due_weeks w
        UNION ALL
        SELECT k.user_id, 'cooked'::text,
               jsonb_build_object('exams', jsonb_agg(
                   jsonb_build_object('course', k.course, 'title', k.title, 'category', k.category)
                   ORDER BY k.due, k.course, k.title))
        FROM due_cooked k
        GROUP BY k.user_id
        UNION ALL
        SELECT x.user_id, 'wrapped'::text,
               jsonb_build_object('term', x.term_key, 'label', x.label, 'survived', x.survived)
        FROM due_wrapped x
        UNION ALL
        SELECT t.user_id, 'today'::text,
               jsonb_build_object('today', jsonb_agg(
                   jsonb_build_object('course', t.course, 'title', t.title, 'date', t.due, 'time', t.due_time,
                                      'category', t.category, 'weight', t.weight)
                   ORDER BY t.due_time NULLS LAST, t.course, t.title))
        FROM due_today t
        GROUP BY t.user_id
        UNION ALL
        SELECT n.user_id, 'new_term'::text, jsonb_build_object('term', n.term_key, 'label', n.label)
        FROM due_terms n
        UNION ALL
        SELECT g.user_id, 'date_change'::text,
               jsonb_build_object('changes', jsonb_agg(
                   jsonb_build_object('kind', g.kind, 'course', g.course, 'title', g.title,
                                      'from', g.from_date, 'to', g.to_date, 'classmates', g.classmates)
                   ORDER BY g.to_date, g.course, g.title))
        FROM due_changes g
        GROUP BY g.user_id
    )
    SELECT i.user_id, i.kind, i.data,
           public.study_buddy_unread_for(i.user_id),
           (SELECT coalesce(jsonb_agg(jsonb_build_object(
                       'endpoint', p.endpoint,
                       'keys', jsonb_build_object('p256dh', p.p256dh, 'auth', p.auth))), '[]'::jsonb)
            FROM public.push_subscriptions p WHERE p.user_id = i.user_id)
    FROM items i;
END;
$$;


-- Everything claim_due_notifications returns, as one JSON list. The Edge Function calls this one: the API
-- returns at most 1,000 rows of a table, but a single value is never cut short.
CREATE OR REPLACE FUNCTION public.claim_due_notifications_json(p_now TIMESTAMPTZ DEFAULT now())
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM public.claim_due_notifications(p_now) c;
$$;

-- ---------------------------------------------------------------------------------------------------
-- created_at is the database's to set
-- ---------------------------------------------------------------------------------------------------

-- Only for the app's own roles, so a test script or a fix run in the SQL Editor can still set it
CREATE OR REPLACE FUNCTION public.deadlines_pin_created_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon') THEN
        IF TG_OP = 'INSERT' THEN
            NEW.created_at := now();
        ELSE
            NEW.created_at := OLD.created_at;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deadlines_pin_created_at ON public.deadlines;
CREATE TRIGGER deadlines_pin_created_at
BEFORE INSERT OR UPDATE ON public.deadlines
FOR EACH ROW EXECUTE FUNCTION public.deadlines_pin_created_at();

REVOKE EXECUTE ON FUNCTION public.exam_poll_results(TEXT, TEXT, TEXT, DATE) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.is_sat_exam(TEXT, TEXT, TIME) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.is_named_final_exam(TEXT) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pending_cooked_asks(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pending_wrapped(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.share_syllabus(TEXT, TEXT, JSONB) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.share_syllabus(TEXT, TEXT, JSONB) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.deadline_links_on_move() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.date_suggestions_for(UUID, TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.final_suggestions_for(UUID, TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pending_date_changes(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_due_notifications_json(TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.deadlines_pin_created_at() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications(TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_due_notifications_json(TIMESTAMPTZ) TO service_role;
