-- "Classmates moved this date" does the same thing with less work. Run after 20270119100000_coin_raise.sql, or on its
-- own: it only needs 20261204100000_review_fixes.sql. Safe to run twice.
--
-- date_suggestions_for() runs every time someone opens the calendar. It looked up every classmate's copy of every
-- upcoming deadline, though nearly all of them never moved anything, so it got slower with every person in a course:
-- it was the slowest part of opening the app with 500 simulated students. A copy only ever matters below when it was
-- moved (votes need moved_at) or its owner pressed "Keep mine" (against needs kept_date), so now only those are looked
-- up. The rules are unchanged, and test_date_changes.sql still checks them.
--
-- Everything else in the function is the copy from 20261204100000_review_fixes.sql.

BEGIN;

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
          -- Only copies that could count below: a vote needs moved_at, a "Keep mine" needs kept_date
          AND (o.moved_at IS NOT NULL OR o.kept_date IS NOT NULL)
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
REVOKE EXECUTE ON FUNCTION public.date_suggestions_for(UUID, TIMESTAMPTZ) FROM public, anon, authenticated;

COMMIT;
