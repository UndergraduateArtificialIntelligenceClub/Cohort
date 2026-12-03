-- Unblocking a study buddy, from "Blocked people" on the Manage account page.
-- Run after 20261201120000_profiles_bio.sql. Safe to run twice.
--
-- Until now a block was permanent. Now the person who blocked can undo it. Unblocking only removes your own
-- block, so:
--   - You can be paired again in your other courses. Never in a course where you already had a chat (that rule
--     is in find_study_buddy and stays), so the old chat stays closed and you won't meet in that course again.
--   - If they also blocked you, you still won't be paired.
--   - A report you made stays with the team. Unblocking doesn't withdraw it.
-- They're never told about the block or the unblock.
--
-- study_blocks stays unreadable to users (so nobody can see who blocked them). These functions only ever return
-- or change the rows where you are the blocker.

-- The people I've blocked, newest first: first name and course from our latest chat (study_matches keeps the
-- first name from match time; nobody can read auth.users), and whether I reported them
CREATE OR REPLACE FUNCTION public.my_study_blocks()
RETURNS TABLE (user_id UUID, name TEXT, course TEXT, blocked_at TIMESTAMPTZ, reported BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        b.blocked,
        coalesce(last_chat.name, 'Classmate'),
        last_chat.course,
        b.created_at,
        EXISTS (
            SELECT 1 FROM public.study_buddy_reports r
            WHERE r.reported_by = b.blocker AND r.reported_user = b.blocked
        )
    FROM public.study_blocks b
    LEFT JOIN LATERAL (
        SELECT
            CASE WHEN m.user_a = b.blocked THEN m.user_a_name ELSE m.user_b_name END AS name,
            m.course
        FROM public.study_matches m
        WHERE (m.user_a = b.blocker AND m.user_b = b.blocked) OR (m.user_a = b.blocked AND m.user_b = b.blocker)
        ORDER BY m.created_at DESC
        LIMIT 1
    ) last_chat ON true
    WHERE b.blocker = (SELECT auth.uid())
    ORDER BY b.created_at DESC;
$$;

-- "Unblock". Removes only my block on them.
CREATE OR REPLACE FUNCTION public.unblock_study_buddy(p_user UUID)
RETURNS void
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
    DELETE FROM public.study_blocks WHERE blocker = me AND blocked = p_user;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.my_study_blocks() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.unblock_study_buddy(UUID) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_study_blocks() TO authenticated;
GRANT EXECUTE ON FUNCTION public.unblock_study_buddy(UUID) TO authenticated;
