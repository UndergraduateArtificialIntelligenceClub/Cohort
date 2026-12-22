-- Course links: mycohort.ca/c/cmput-174 shows a course's deadlines to anyone, before they have an account.
-- Run after 20270115100000_invite_contest_fair_count.sql. Safe to run twice.
--
-- The course library could only be read after logging in, so a link to it was worth nothing in a course Discord:
-- 300 classmates saw a login page. public_course() lets the page behind a course link show what the library has
-- for that one course to someone who isn't logged in: the course code, the prof's name as it's written on the
-- syllabus, each graded item's name, date, time, kind and weight, and how many classmates use it.
--
-- What it never returns: who shared it (the library never says, CLAUDE.md "Privacy"), the sentence quoted from
-- the syllabus (source_text), mistake reports, or anything about a person. It answers for one exact course code
-- at a time and has no way to list or search courses, so the library can't be read out through it. Like the
-- library itself, a course drops out once its last deadline has passed.
--
-- Only syllabi shared (or last changed) from December 22, 2026 on (course_links_since()): that's when the Terms
-- and the Privacy Policy started saying a shared course has a link anyone can open. People who shared before then
-- were told "other Cohort users", so theirs stay behind the login unless they share the course again. The fall
-- term's entries had dropped out of the library by then: one entry was listed that day. If this ships later than
-- that date, move the date here, COURSE_LINKS_SINCE in frontend/src/lib/courseLink.ts (which only hides the share
-- button on entries without a link), LEGAL_UPDATED in frontend/src/lib/legal.ts and the date on both legal pages.
--
-- When a course has several entries (different profs), it's the one most classmates use, the same one the
-- library lists first. "sections" says how many there are, so the page can say there's more than one.
--
-- To take this out again: DROP FUNCTION public.public_course(TEXT); DROP FUNCTION public.course_links_since();
-- Nothing else is added or changed.

BEGIN;

-- The moment the Terms started saying shared syllabi have a public link. Edmonton time.
CREATE OR REPLACE FUNCTION public.course_links_since()
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT '2026-12-22 00:00'::TIMESTAMP AT TIME ZONE 'America/Edmonton';
$$;

CREATE OR REPLACE FUNCTION public.public_course(p_course TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH listed AS (
        SELECT s.id, s.course, s.instructor, s.deadlines, s.use_count, s.updated_at
        FROM public.shared_syllabi s
        WHERE char_length(coalesce(p_course, '')) BETWEEN 1 AND 50
          AND s.course = public.normalize_course(p_course)
          AND s.last_deadline >= (now() AT TIME ZONE 'America/Edmonton')::DATE
          AND s.updated_at >= public.course_links_since()
    ),
    top AS (
        SELECT * FROM listed ORDER BY use_count DESC, updated_at DESC LIMIT 1
    )
    SELECT jsonb_build_object(
        'course', top.course,
        'instructor', top.instructor,
        'classmates', top.use_count,
        'sections', (SELECT count(*) FROM listed),
        'updated_at', top.updated_at,
        'deadlines', (
            SELECT coalesce(jsonb_agg(jsonb_build_object(
                       'title', d ->> 'title',
                       'date', d ->> 'date',
                       'time', d ->> 'time',
                       'category', d ->> 'category',
                       'weight', d -> 'weight'
                   ) ORDER BY d ->> 'date', d ->> 'time' NULLS LAST, d ->> 'title'), '[]'::JSONB)
            FROM jsonb_array_elements(top.deadlines) d
            WHERE jsonb_typeof(d) = 'object')
    )
    FROM top;
$$;

REVOKE EXECUTE ON FUNCTION public.course_links_since() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.public_course(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_course(TEXT) TO anon, authenticated;

COMMIT;
