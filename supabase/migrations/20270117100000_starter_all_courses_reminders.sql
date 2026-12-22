-- Two more starter quests, "Add all your courses" and "Turn on reminders", and how many courses someone is taking
-- each term. Run after 20270115100000_invite_contest_fair_count.sql. Safe to run twice.
--
-- Why: a calendar with one of someone's five courses isn't worth coming back to, and on iPhone reminders only reach
-- people who put Cohort on their Home Screen. Those two decide who keeps using Cohort, so they're paid for now.
--
-- How many courses: people take different numbers (three, five, six), so the app asks right after a course is saved
-- (components/SavedPopup.tsx), once per term, and keeps the answer in term_course_counts. The calendar then shows
-- "2 of 5 Winter 2027 courses added" until they're all in (components/CourseCountCard.tsx).
--
-- A course counts as added for a term once it has any school deadline dated inside that term (public.term_of()), the
-- same rule as coursesInTerm() in frontend/src/lib/courseCount.ts: change both together. Counting by the term's dates,
-- not by what's still to come, means a course whose last deadline has passed still counts in April. Typed-in dates
-- count; personal items never do.
--
-- The quest's goal is the number from the term answered most recently. Someone who never answered needs 3 courses in
-- one term, so people who already have a full term on Cohort can claim it straight away, like the other starter
-- quests. "Turn on reminders" is done while any of their devices has notifications on (push_subscriptions).
--
-- Older copies of the app skip starter quests they don't know (loadStarterQuests() in frontend/src/lib/coins.ts,
-- there since starter quests began), so this can run before or after the app update.
--
-- Everything in starter_quest_progress() other than the two new keys is the same as in
-- 20261231170000_starter_plan_today.sql. claim_starter_quest() is unchanged: it pays what my_starter_quests() says.

-- ---------- How many courses, per term ----------

CREATE TABLE IF NOT EXISTS public.term_course_counts (
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    -- public.term_of()'s key, like "2027-winter"
    term TEXT NOT NULL CHECK (term ~ '^[0-9]{4}-(winter|summer|fall)$'),
    -- Same limit as MAX_COURSES in frontend/src/lib/courseCount.ts
    courses SMALLINT NOT NULL CHECK (courses BETWEEN 1 AND 7),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, term)
);

ALTER TABLE public.term_course_counts ENABLE ROW LEVEL SECURITY;

-- Only your own: nobody else sees how many courses you take
DROP POLICY IF EXISTS "Users can read their own course counts" ON public.term_course_counts;
CREATE POLICY "Users can read their own course counts"
ON public.term_course_counts
FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = user_id);

-- Written only through set_term_courses(), which stamps updated_at, so "the term answered most recently" is real
REVOKE ALL ON public.term_course_counts FROM anon, authenticated;
GRANT SELECT ON public.term_course_counts TO authenticated;

CREATE OR REPLACE FUNCTION public.set_term_courses(p_term TEXT, p_courses INT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF p_courses IS NULL OR p_courses NOT BETWEEN 1 AND 7 THEN
        RAISE EXCEPTION 'Pick a number from 1 to 7.';
    END IF;
    INSERT INTO public.term_course_counts (user_id, term, courses)
    VALUES (me, p_term, p_courses)
    ON CONFLICT (user_id, term) DO UPDATE SET courses = EXCLUDED.courses, updated_at = clock_timestamp();
END;
$$;

-- ---------- Counting ----------

-- How many different courses someone has a school deadline for inside one term
CREATE OR REPLACE FUNCTION public.courses_in_term(p_user UUID, p_term TEXT)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT count(DISTINCT public.normalize_course(d.course))::int
    FROM public.deadlines d
    CROSS JOIN LATERAL public.term_of(d.date) t
    WHERE d.user_id = p_user AND NOT d.personal AND t.key = p_term;
$$;

-- The "Add all your courses" goal: the number from the term answered most recently, or 3
CREATE OR REPLACE FUNCTION public.all_courses_goal(p_user UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT coalesce(
        (SELECT c.courses::int FROM public.term_course_counts c
         WHERE c.user_id = p_user
         ORDER BY c.updated_at DESC, c.term DESC
         LIMIT 1),
        3);
$$;

-- ---------- The quests ----------

-- In the order they're shown: getting the calendar full and the reminders on come right after the first course
CREATE OR REPLACE FUNCTION public.starter_quest_pool()
RETURNS TABLE (key TEXT, goal INT, reward INT, ord INT)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    VALUES
        ('add-course', 1, 30, 1),
        ('all-courses', 3, 30, 2), -- the goal here is only for anyone who never said; see all_courses_goal()
        ('reminders-on', 1, 25, 3),
        ('first-on-time', 1, 25, 4),
        ('plan-today', 1, 20, 5),
        ('pick-picture', 1, 15, 6),
        ('find-classmate', 1, 30, 7),
        ('say-hi', 1, 15, 8);
$$;

CREATE OR REPLACE FUNCTION public.starter_quest_progress(p_user UUID, p_key TEXT)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_key
        WHEN 'add-course' THEN (
            SELECT count(*) FROM public.deadlines d WHERE d.user_id = p_user AND NOT d.personal)
        WHEN 'all-courses' THEN coalesce(
            -- The term they answered most recently
            (SELECT public.courses_in_term(p_user, c.term) FROM public.term_course_counts c
             WHERE c.user_id = p_user
             ORDER BY c.updated_at DESC, c.term DESC
             LIMIT 1),
            -- Never answered: their fullest term
            (SELECT max(n) FROM (
                SELECT count(DISTINCT public.normalize_course(d.course)) AS n
                FROM public.deadlines d
                CROSS JOIN LATERAL public.term_of(d.date) t
                WHERE d.user_id = p_user AND NOT d.personal
                GROUP BY t.key) terms),
            0)
        WHEN 'reminders-on' THEN (
            SELECT count(*) FROM public.push_subscriptions s WHERE s.user_id = p_user)
        WHEN 'first-on-time' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.created_at) < d.date
              AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time))
        WHEN 'plan-today' THEN greatest(
            (SELECT count(*) FROM public.planner_activity a WHERE a.user_id = p_user AND a.kind = 'planned'),
            (SELECT count(*) FROM public.todos t WHERE t.user_id = p_user AND t.list = 'today'))
        WHEN 'pick-picture' THEN (
            SELECT count(*) FROM public.profiles p
            WHERE p.user_id = p_user AND (p.avatar_emoji IS NOT NULL OR p.avatar_photo IS NOT NULL))
        WHEN 'find-classmate' THEN (
            -- A study buddy or a friend, even one whose chat has since ended
            SELECT count(*) FROM public.study_matches m WHERE p_user IN (m.user_a, m.user_b))
        WHEN 'say-hi' THEN (
            SELECT count(*) FROM public.study_messages m WHERE m.sender = p_user)
        ELSE 0
    END::int;
$$;

-- Same as in 20261219100000_starter_quests.sql, except that "Add all your courses" has each person's own goal
CREATE OR REPLACE FUNCTION public.my_starter_quests()
RETURNS TABLE (key TEXT, goal INT, reward INT, progress INT, claimed BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT q.key, g.goal, q.reward,
           least(public.starter_quest_progress(auth.uid(), q.key), g.goal),
           EXISTS (
               SELECT 1 FROM public.coin_ledger c
               WHERE c.user_id = auth.uid() AND c.reason = 'starter' AND c.ref = q.key
           )
    FROM public.starter_quest_pool() q
    CROSS JOIN LATERAL (
        SELECT CASE WHEN q.key = 'all-courses' THEN public.all_courses_goal(auth.uid()) ELSE q.goal END AS goal
    ) g
    WHERE auth.uid() IS NOT NULL
    ORDER BY q.ord;
$$;

REVOKE EXECUTE ON FUNCTION public.starter_quest_progress(UUID, TEXT), public.courses_in_term(UUID, TEXT),
    public.all_courses_goal(UUID) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.starter_quest_pool(), public.my_starter_quests(), public.set_term_courses(TEXT, INT)
    FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_starter_quests(), public.set_term_courses(TEXT, INT) TO authenticated;
