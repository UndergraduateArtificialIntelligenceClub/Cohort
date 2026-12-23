-- "How cooked are you?" is on for every course (decided 2026-12-22). It had been off since 2026-12-05
-- (20261210100000_cooked_poll_courses.sql), when it was only asked in courses listed in cooked_poll_courses, and
-- that list was never filled in. "How ready are you?" comes before an exam and "How cooked are you?" after it, so
-- having only the first one was half a feature.
--
-- This takes the course check out of pending_cooked_asks() (the push), and drops the list, which nothing reads any
-- more. The card on the calendar follows the same rule in cookedOpen() in frontend/src/lib/examPoll.ts. Everything
-- else is as it was: only exams you sit, one push per exam, never in quiet hours, never for personal items.
--
-- Run after 20270116100000_course_links.sql. Safe to run twice. Best run around when the frontend that goes with it
-- is deployed: an older frontend can't read the list any more and shows no cooked cards, so a push would open a
-- calendar without the question. Nothing to redeploy on Supabase: the Edge Function asks pending_cooked_asks().

-- Same as in 20261210100000_cooked_poll_courses.sql, for every course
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

REVOKE EXECUTE ON FUNCTION public.pending_cooked_asks(TIMESTAMPTZ) FROM public, anon, authenticated;

DROP TABLE IF EXISTS public.cooked_poll_courses;
