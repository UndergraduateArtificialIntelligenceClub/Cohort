-- "How cooked are you?": a one-tap poll after a quiz, midterm or final.
-- Run after 20261203130000_done_at.sql. Safe to run twice.
--
-- After an exam on your calendar, Cohort asks how it went, from 1 (aced it) to 5 (burnt to a crisp). Once you
-- answer, you see how everyone else who wrote it feels. It gives people a reason to open Cohort after an exam,
-- not only before one, and answering ticks the exam done.
--
-- The rules:
--   Who's "your class"   Everyone who answered for the same course, kind (quiz, midterm, final) and date.
--                        Sections with different profs but the same exam day are counted together.
--   At least 5           Results only show once 5 people have answered, so nobody's answer can be worked out.
--                        Under 5, you see everyone at the U of A who wrote something that week instead (also
--                        only from 5 answers).
--   Answer first         You only get results for exams you've answered about.
--   One answer each      One per person per course, kind and date. Answering again changes it.
--   When                 From the exam's day until a week after (Edmonton time). The app only starts asking
--                        that evening; see lib/cooked.ts.
--   Private              An answer is never shown next to a name. Only totals leave this table.
-- The answer is kept after its deadline is deleted (dropping the course at the end of term), so term wrapped
-- can still say "you said you were cooked 4 times".

CREATE TABLE IF NOT EXISTS public.cooked_votes (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    -- The exam on the person's calendar. Becomes NULL if they delete it; the answer stays.
    deadline_id UUID REFERENCES public.deadlines (id) ON DELETE SET NULL,
    -- Copied from the deadline when they answered, so later edits to it don't move the answer to another class
    course TEXT NOT NULL CHECK (course = public.normalize_course(course) AND course <> ''),
    category TEXT NOT NULL CHECK (category IN ('quiz', 'midterm', 'final')),
    exam_date DATE NOT NULL,
    -- 1 aced it ... 5 burnt to a crisp. The words are in frontend/src/lib/cooked.ts.
    answer SMALLINT NOT NULL CHECK (answer BETWEEN 1 AND 5),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT cooked_votes_one_each UNIQUE (user_id, course, category, exam_date)
);

CREATE INDEX IF NOT EXISTS cooked_votes_class_idx ON public.cooked_votes (course, category, exam_date);
CREATE INDEX IF NOT EXISTS cooked_votes_week_idx ON public.cooked_votes (exam_date);

ALTER TABLE public.cooked_votes ENABLE ROW LEVEL SECURITY;

-- You can read your own answers (term wrapped counts them). Writing only goes through cast_cooked_vote.
DROP POLICY IF EXISTS "Users can read their own cooked answers" ON public.cooked_votes;
CREATE POLICY "Users can read their own cooked answers"
ON public.cooked_votes
FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.cooked_votes FROM anon, authenticated;
GRANT SELECT ON public.cooked_votes TO authenticated;

-- The totals for one exam: { scope, total, counts } where counts[1..5] is how many gave each answer.
--   scope 'class'   5 or more answered for this course, kind and date
--   scope 'campus'  fewer than that, so it's everyone's answers for exams in the same week (Sunday to Saturday)
--   scope 'none'    not even 5 across campus yet: no counts, just how many classmates have answered so far
-- Not callable from the app: cast_cooked_vote and my_cooked_votes decide who gets to see what.
CREATE OR REPLACE FUNCTION public.cooked_results_for(p_course TEXT, p_category TEXT, p_date DATE)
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
        WHERE v.course = p_course AND v.category = p_category AND v.exam_date = p_date
        GROUP BY v.answer
    ), campus AS (
        SELECT v.answer, count(*) AS n
        FROM public.cooked_votes v
        -- The same week on the calendar grid, which starts on Sunday
        WHERE v.exam_date >= p_date - extract(DOW FROM p_date)::int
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

-- Answer for one exam on your calendar, and get the totals back. Also ticks the exam done.
CREATE OR REPLACE FUNCTION public.cast_cooked_vote(p_deadline UUID, p_answer INT)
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
    IF exam.date > today THEN
        RAISE EXCEPTION 'You can answer once the exam day comes.';
    END IF;
    IF exam.date < today - 7 THEN
        RAISE EXCEPTION 'This question closes a week after the exam.';
    END IF;

    INSERT INTO public.cooked_votes (user_id, deadline_id, course, category, exam_date, answer)
    VALUES (me, exam.id, public.normalize_course(exam.course), exam.category, exam.date, p_answer)
    ON CONFLICT ON CONSTRAINT cooked_votes_one_each
    DO UPDATE SET answer = EXCLUDED.answer, deadline_id = EXCLUDED.deadline_id;

    -- They wrote it, so it's done
    UPDATE public.deadlines SET done = TRUE WHERE id = exam.id AND NOT done;

    RETURN public.cooked_results_for(public.normalize_course(exam.course), exam.category, exam.date);
END;
$$;

-- Your answers from the last week, each with its totals, for the cards on the calendar
CREATE OR REPLACE FUNCTION public.my_cooked_votes()
RETURNS TABLE (deadline_id UUID, course TEXT, category TEXT, exam_date DATE, answer INT, results JSONB)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT v.deadline_id, v.course, v.category, v.exam_date, v.answer::int,
           public.cooked_results_for(v.course, v.category, v.exam_date)
    FROM public.cooked_votes v
    WHERE v.user_id = auth.uid()
      AND v.exam_date >= (now() AT TIME ZONE 'America/Edmonton')::date - 7;
$$;

REVOKE EXECUTE ON FUNCTION public.cooked_results_for(TEXT, TEXT, DATE) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cast_cooked_vote(UUID, INT) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.my_cooked_votes() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cast_cooked_vote(UUID, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_cooked_votes() TO authenticated;
