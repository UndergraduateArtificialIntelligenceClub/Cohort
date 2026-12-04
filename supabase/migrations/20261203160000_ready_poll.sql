-- "How ready are you?": the same one-tap poll as "How cooked are you?", asked before an exam instead of after.
-- Run after 20261203150000_more_notifications.sql. Safe to run twice.
--
-- The day before a midterm or final, Cohort asks how ready you feel, from 1 (ready) to 5 (not at all). Once
-- you answer, you see how the rest of the class feels, and someone who isn't ready is pointed at study buddy.
-- It's one more reason to open the app the night before, when a study partner is most useful.
--
-- It lives in the same table as the after-exam answers, told apart by a new column:
--   cooked_votes.kind   'cooked' (after, the default, so existing rows keep their meaning) or 'ready' (before).
--                       One answer of each kind per person per course, kind of exam and date.
-- Everything else is the same as in 20261203140000_cooked_poll.sql: results only from 5 answers, your class
-- first and then everyone at the U of A that week, answer before you see anything, totals only.
-- The two kinds are never mixed: "ready" answers only count toward "ready" totals.
--
-- When you can answer (Edmonton time):
--   ready    from 3 days before the exam until its day. The app only asks the day before; see lib/examPoll.ts.
--   cooked   from the exam's day until a week after, as before. Only this one ticks the exam done.
--
-- The app now calls cast_exam_vote and my_exam_votes. cast_cooked_vote and my_cooked_votes stay, doing what
-- they did, so the frontend that's live while this runs keeps working.

ALTER TABLE public.cooked_votes
    ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'cooked' CHECK (kind IN ('ready', 'cooked'));

ALTER TABLE public.cooked_votes DROP CONSTRAINT IF EXISTS cooked_votes_one_each;
ALTER TABLE public.cooked_votes
    ADD CONSTRAINT cooked_votes_one_each UNIQUE (user_id, course, category, exam_date, kind);

DROP INDEX IF EXISTS public.cooked_votes_class_idx;
CREATE INDEX IF NOT EXISTS cooked_votes_class_idx ON public.cooked_votes (course, category, exam_date, kind);

-- The totals for one exam and one kind of question: { scope, total, counts }, exactly as cooked_results_for
-- gave them (see 20261203140000_cooked_poll.sql), which this replaces.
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
               (SELECT coalesce(sum(n), 0) FROM campus)::int AS campus_total
    )
    SELECT CASE
        WHEN t.class_total >= 5 THEN jsonb_build_object(
            'scope', 'class', 'total', t.class_total,
            'counts', (SELECT jsonb_agg(coalesce(c.n, 0) ORDER BY a.answer)
                       FROM answers a LEFT JOIN class c ON c.answer = a.answer))
        WHEN t.campus_total >= 5 THEN jsonb_build_object(
            'scope', 'campus', 'total', t.campus_total,
            'counts', (SELECT jsonb_agg(coalesce(c.n, 0) ORDER BY a.answer)
                       FROM answers a LEFT JOIN campus c ON c.answer = a.answer))
        ELSE jsonb_build_object('scope', 'none', 'total', t.class_total)
    END
    FROM totals t;
$$;

DROP FUNCTION IF EXISTS public.cooked_results_for(TEXT, TEXT, DATE);

-- Answer either question for one exam on your calendar, and get the totals back.
CREATE OR REPLACE FUNCTION public.cast_exam_vote(p_deadline UUID, p_kind TEXT, p_answer INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    today DATE := (now() AT TIME ZONE 'America/Edmonton')::date;
    exam RECORD;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF p_kind IS NULL OR p_kind NOT IN ('ready', 'cooked') THEN
        RAISE EXCEPTION 'That isn''t one of the two questions.';
    END IF;
    IF p_answer IS NULL OR p_answer NOT BETWEEN 1 AND 5 THEN
        RAISE EXCEPTION 'Pick one of the five answers.';
    END IF;

    SELECT d.id, d.course, d.category, d.date INTO exam
    FROM public.deadlines d
    WHERE d.id = p_deadline AND d.user_id = me;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That isn''t on your calendar.';
    END IF;
    -- Personal items have no course, so they can never be in a class's count
    IF exam.course IS NULL OR exam.category NOT IN ('quiz', 'midterm', 'final') THEN
        RAISE EXCEPTION 'Only quizzes, midterms and finals have this question.';
    END IF;

    IF p_kind = 'cooked' THEN
        IF exam.date > today THEN
            RAISE EXCEPTION 'You can answer once the exam day comes.';
        END IF;
        IF exam.date < today - 7 THEN
            RAISE EXCEPTION 'This question closes a week after the exam.';
        END IF;
    ELSE
        IF exam.date < today THEN
            RAISE EXCEPTION 'This question closes once the exam day has passed.';
        END IF;
        IF exam.date > today + 3 THEN
            RAISE EXCEPTION 'This question opens 3 days before the exam.';
        END IF;
    END IF;

    INSERT INTO public.cooked_votes (user_id, deadline_id, course, category, exam_date, kind, answer)
    VALUES (me, exam.id, public.normalize_course(exam.course), exam.category, exam.date, p_kind, p_answer)
    ON CONFLICT ON CONSTRAINT cooked_votes_one_each
    DO UPDATE SET answer = EXCLUDED.answer, deadline_id = EXCLUDED.deadline_id;

    -- "How did it go?" means they wrote it, so it's done. Feeling ready doesn't.
    IF p_kind = 'cooked' THEN
        UPDATE public.deadlines SET done = TRUE WHERE id = exam.id AND NOT done;
    END IF;

    RETURN public.exam_poll_results(p_kind, public.normalize_course(exam.course), exam.category, exam.date);
END;
$$;

-- Your answers to both questions for exams from a week ago onward, each with its totals: for the cards on the
-- calendar and the results in an exam's popup
CREATE OR REPLACE FUNCTION public.my_exam_votes()
RETURNS TABLE (kind TEXT, deadline_id UUID, course TEXT, category TEXT, exam_date DATE, answer INT, results JSONB)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT v.kind, v.deadline_id, v.course, v.category, v.exam_date, v.answer::int,
           public.exam_poll_results(v.kind, v.course, v.category, v.exam_date)
    FROM public.cooked_votes v
    WHERE v.user_id = auth.uid()
      AND v.exam_date >= (now() AT TIME ZONE 'America/Edmonton')::date - 7;
$$;

-- The two older functions, kept working for the frontend that's live until the new one is deployed
CREATE OR REPLACE FUNCTION public.cast_cooked_vote(p_deadline UUID, p_answer INT)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.cast_exam_vote(p_deadline, 'cooked', p_answer);
$$;

CREATE OR REPLACE FUNCTION public.my_cooked_votes()
RETURNS TABLE (deadline_id UUID, course TEXT, category TEXT, exam_date DATE, answer INT, results JSONB)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT v.deadline_id, v.course, v.category, v.exam_date, v.answer, v.results
    FROM public.my_exam_votes() v
    WHERE v.kind = 'cooked';
$$;

-- Same as in 20261203150000_more_notifications.sql, except a "ready" answer no longer counts as having
-- answered "How cooked are you?": only a 'cooked' answer stops the nudge.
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
      AND d.category IN ('midterm', 'final')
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

REVOKE EXECUTE ON FUNCTION public.exam_poll_results(TEXT, TEXT, TEXT, DATE) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cast_exam_vote(UUID, TEXT, INT) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.my_exam_votes() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.cast_cooked_vote(UUID, INT) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.my_cooked_votes() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.pending_cooked_asks(TIMESTAMPTZ) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cast_exam_vote(UUID, TEXT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_exam_votes() TO authenticated;
GRANT EXECUTE ON FUNCTION public.cast_cooked_vote(UUID, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_cooked_votes() TO authenticated;
