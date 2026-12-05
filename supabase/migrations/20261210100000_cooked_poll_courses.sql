-- "How cooked are you?" is off for now, until the team has tried it on one course first (decided 2026-12-05).
-- It now only asks about exams in a course listed in cooked_poll_courses, both the card on the calendar and the
-- 5pm push. The list starts empty, so nobody is asked. "How ready are you?" the day before isn't affected.
--
-- To try it on a course (the biggest ones are on /admin under "Biggest courses this term"), in the SQL Editor:
--   INSERT INTO public.cooked_poll_courses (course) VALUES (public.normalize_course('CMPUT 174'))
--   ON CONFLICT DO NOTHING;
-- To turn it off again:
--   DELETE FROM public.cooked_poll_courses WHERE course = 'CMPUT 174';
-- Once it's ready for everyone, a later migration should drop this check rather than list every course.
--
-- The app reads the list to decide which exams get a card (lib/examPoll.ts). Course codes are all it holds, so
-- anyone logged in can read it; only the team, in the SQL Editor, can change it.
-- Run after 20261209110000_library_undated.sql. Safe to run twice. Run it before deploying the frontend that goes
-- with it: until then that frontend can't load the list and shows no cooked cards, which is the same as off.
-- Nothing to redeploy: the Edge Function asks pending_cooked_asks(), which this replaces.

CREATE TABLE IF NOT EXISTS public.cooked_poll_courses (
    course TEXT PRIMARY KEY CHECK (course = public.normalize_course(course)),
    added_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.cooked_poll_courses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cooked_poll_courses FROM anon, authenticated;
GRANT SELECT ON public.cooked_poll_courses TO authenticated;

DROP POLICY IF EXISTS "Logged in users can see which courses get the cooked poll" ON public.cooked_poll_courses;
CREATE POLICY "Logged in users can see which courses get the cooked poll"
    ON public.cooked_poll_courses FOR SELECT TO authenticated USING (true);

-- Same as in 20261204100000_review_fixes.sql, except only for courses in cooked_poll_courses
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
      AND public.normalize_course(d.course) IN (SELECT k.course FROM public.cooked_poll_courses k)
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

REVOKE EXECUTE ON FUNCTION public.pending_cooked_asks(TIMESTAMPTZ) FROM public, anon, authenticated;
