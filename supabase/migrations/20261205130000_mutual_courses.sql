-- Classes you share with a study buddy, shown in their profile popup (frontend/src/components/BuddyProfile.tsx).
-- Run after 20261203150000_more_notifications.sql (term_of). Safe to run twice.
--
-- A class counts when you both have a deadline in it this term (Edmonton's today, same terms as term_of), so a
-- course one of you took last year doesn't show up. Personal items have no course and never count.
--
-- Who sees it: only the two people in an active match, like the bio (study_buddy_bio in
-- 20261201120000_profiles_bio.sql). It returns course codes only, never deadlines, dates or anything else from the
-- other person's calendar, and courses only one of you has stay hidden. The app can't read anyone else's
-- deadlines directly, so this is the only way in.

-- The courses both people in my chat have this term, sorted. Includes the course we matched in when we both have
-- deadlines there. NULL when the chat has ended or isn't mine.
CREATE OR REPLACE FUNCTION public.mutual_courses(p_match_id BIGINT)
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH pair AS (
        SELECT m.user_a, m.user_b
        FROM public.study_matches m
        WHERE m.id = p_match_id
          AND m.ended_at IS NULL
          AND (SELECT auth.uid()) IN (m.user_a, m.user_b)
    ),
    term AS (
        SELECT first_day, last_day FROM public.term_of((now() AT TIME ZONE 'America/Edmonton')::date)
    ),
    shared AS (
        -- Rows saved before course names were normalized may still be "Stat 151"
        SELECT public.normalize_course(d.course) AS course
        FROM public.deadlines d, pair, term
        WHERE d.user_id IN (pair.user_a, pair.user_b)
          AND d.course IS NOT NULL
          AND d.date BETWEEN term.first_day AND term.last_day
        GROUP BY 1
        HAVING count(DISTINCT d.user_id) = 2
    )
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM pair) THEN coalesce((SELECT array_agg(course ORDER BY course) FROM shared), '{}')
    END;
$$;

REVOKE EXECUTE ON FUNCTION public.mutual_courses(BIGINT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.mutual_courses(BIGINT) TO authenticated;
