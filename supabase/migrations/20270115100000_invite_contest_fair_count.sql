-- Invite contest: three fixes to what counts, found looking for ways to game it before it starts on January 4,
-- 2027. Run after 20261230160000_invite_contest.sql (and before January 4). Safe to run twice.
--
-- 1. An account made with a "+" address (ccid+1@ualberta.ca) doesn't count. U of A mail is Google, so every
--    ccid+anything@ualberta.ca lands in the same inbox: one person could make as many confirmed accounts as they
--    like and have them all accept their own link. Google sign-in never gives a "+" address and real students sign
--    up with their plain CCID, so nobody honest loses an invite. The plain address still counts, once.
--
-- 2. A friend counts from the moment they actually add their first course, written down when it happens
--    (invite_joins.counted_at), instead of being worked out from their deadlines whenever the board loads. Before,
--    the time used was the deadline's created_at, and a deadline's course can be edited: someone could add a
--    personal item (no course) during the contest, give it a course after the contest ended, and count back in
--    January. Now that edit is written down with the time it was made, after the end, so it doesn't count. A
--    friend who counted stays counted if they later delete that deadline (the rule is "add their first course").
--
-- 3. The board freezes when the contest ends (midnight February 4, Edmonton): the final standings are saved in
--    invite_contest_final, so nothing done afterwards (a friend deleting their account, a late course) changes who
--    won. A pg_cron job saves them within the hour after the end, and invite_board() and the team's winner query in
--    docs/how-it-works.md save them first too if that hasn't happened yet (freeze_invite_contest(), only once).
--
-- contest_invites() is still the only place the counting rules live; the dates are still invite_contest().

BEGIN;

-- ---------------------------------------------------------------------------------------------------
-- 1. "+" addresses
-- ---------------------------------------------------------------------------------------------------

-- True for an address with a "+" tag before the @. NULL emails (none today) aren't tagged.
CREATE OR REPLACE FUNCTION public.is_tagged_email(p_email TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT strpos(split_part(coalesce(p_email, ''), '@', 1), '+') > 0;
$$;

-- ---------------------------------------------------------------------------------------------------
-- 2. When a friend counted, written down when it happens
-- ---------------------------------------------------------------------------------------------------

-- When they had joined from the link and had a course on Cohort, whichever came last. NULL until both.
ALTER TABLE public.invite_joins ADD COLUMN IF NOT EXISTS counted_at TIMESTAMPTZ;

-- Rows from before this file: the old rule, from their deadlines as they are now
UPDATE public.invite_joins j
SET counted_at = greatest(j.joined_at, first_course.at)
FROM (
    SELECT d.user_id, min(d.created_at) AS at FROM public.deadlines d WHERE NOT d.personal GROUP BY d.user_id
) first_course
WHERE first_course.user_id = j.invitee AND j.counted_at IS NULL;

-- Someone who already has a course when they accept a link counts right away
CREATE OR REPLACE FUNCTION public.invite_joins_counted_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.counted_at IS NULL THEN
        SELECT CASE WHEN min(d.created_at) IS NOT NULL THEN greatest(NEW.joined_at, min(d.created_at)) END
        INTO NEW.counted_at
        FROM public.deadlines d WHERE d.user_id = NEW.invitee AND NOT d.personal;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS invite_joins_counted_at ON public.invite_joins;
CREATE TRIGGER invite_joins_counted_at
BEFORE INSERT ON public.invite_joins
FOR EACH ROW EXECUTE FUNCTION public.invite_joins_counted_at();

-- Their first course: a new deadline with a course (its created_at, which the app can't set), or a personal item
-- given a course (now, when the edit is made). Only the first one counts; later ones find counted_at set.
CREATE OR REPLACE FUNCTION public.invite_joins_first_course()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.invite_joins
    SET counted_at = greatest(joined_at, CASE WHEN TG_OP = 'INSERT' THEN NEW.created_at ELSE now() END)
    WHERE invitee = NEW.user_id AND counted_at IS NULL;
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.invite_joins_first_course() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.invite_joins_counted_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deadlines_invite_first_course ON public.deadlines;
CREATE TRIGGER deadlines_invite_first_course
AFTER INSERT OR UPDATE OF course ON public.deadlines
FOR EACH ROW WHEN (NEW.course IS NOT NULL)
EXECUTE FUNCTION public.invite_joins_first_course();

-- Same as in 20261230160000_invite_contest.sql, but counting from counted_at and leaving out "+" addresses
CREATE OR REPLACE FUNCTION public.contest_invites(p_start TIMESTAMPTZ, p_end TIMESTAMPTZ)
RETURNS TABLE (inviter UUID, invites INT, counted_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT j.inviter, count(*)::int, max(j.counted_at)
    FROM public.invite_joins j
    JOIN auth.users invitee ON invitee.id = j.invitee
    -- A new account, made during the contest
    WHERE invitee.created_at >= p_start
      -- ccid+1@, ccid+2@... are all one inbox
      AND NOT public.is_tagged_email(invitee.email)
      -- Joined from the link during the contest, and added their first course before it ended
      AND j.joined_at >= p_start AND j.joined_at < p_end
      AND j.counted_at IS NOT NULL AND j.counted_at < p_end
      -- The team can't win its own contest
      AND NOT EXISTS (SELECT 1 FROM public.metrics_admins t WHERE t.user_id = j.inviter)
    GROUP BY j.inviter;
$$;

REVOKE EXECUTE ON FUNCTION public.contest_invites(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 3. The final standings, saved once at the end
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.invite_contest_final (
    place INT PRIMARY KEY,
    -- An inviter who deletes their account leaves the board; the places below don't move up
    inviter UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    invites INT NOT NULL,
    counted_at TIMESTAMPTZ NOT NULL
);

-- One row once the standings are saved (the board can be empty and still be final)
CREATE TABLE IF NOT EXISTS public.invite_contest_frozen (
    only_row BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_row),
    frozen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Only through invite_board() and the SQL Editor
ALTER TABLE public.invite_contest_final ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_contest_frozen ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invite_contest_final FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.invite_contest_frozen FROM PUBLIC, anon, authenticated;

-- Saves the final standings once the contest is over. Returns whether they're saved. p_now is only for tests.
CREATE OR REPLACE FUNCTION public.freeze_invite_contest(p_now TIMESTAMPTZ DEFAULT now())
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    contest RECORD;
BEGIN
    SELECT * INTO contest FROM public.invite_contest();
    IF p_now < contest.ends_at THEN
        RETURN false;
    END IF;
    -- Two board loads at the same moment save it once
    PERFORM pg_advisory_xact_lock(hashtext('cohort.freeze_invite_contest'));
    IF EXISTS (SELECT 1 FROM public.invite_contest_frozen) THEN
        RETURN true;
    END IF;
    INSERT INTO public.invite_contest_final (place, inviter, invites, counted_at)
    SELECT row_number() OVER (ORDER BY c.invites DESC, c.counted_at, c.inviter)::int, c.inviter, c.invites, c.counted_at
    FROM public.contest_invites(contest.starts_at, contest.ends_at) c;
    INSERT INTO public.invite_contest_frozen (frozen_at) VALUES (p_now);
    RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.freeze_invite_contest(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- Every hour on February 4 (pg_cron's clock is UTC): the first run after midnight in Edmonton saves them, and the
-- rest do nothing. Hourly rather than one exact minute, so it doesn't depend on the server's time zone files
-- knowing Edmonton is UTC-6 all year now. It comes round again every February 4, when there's nothing left to do.
-- cron.schedule replaces a job with the same name.
SELECT cron.schedule('cohort-freeze-invite-contest', '1 * 4 2 *', 'SELECT public.freeze_invite_contest()');

-- Same as in 20261230160000_invite_contest.sql, but the final standings once it's over, and "waiting" from
-- counted_at without "+" accounts (they'd never count). No longer STABLE: it may save the final standings.
CREATE OR REPLACE FUNCTION public.invite_board()
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    contest RECORD;
    is_final BOOLEAN;
    result JSONB;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    SELECT * INTO contest FROM public.invite_contest();
    is_final := public.freeze_invite_contest();

    WITH ranked AS (
        SELECT f.inviter, f.invites, f.place FROM public.invite_contest_final f WHERE is_final
        UNION ALL
        SELECT c.inviter, c.invites,
               row_number() OVER (ORDER BY c.invites DESC, c.counted_at, c.inviter)::int AS place
        FROM public.contest_invites(contest.starts_at, contest.ends_at) c
        WHERE NOT is_final
    )
    SELECT jsonb_build_object(
        'starts_at', contest.starts_at,
        'ends_at', contest.ends_at,
        'inviters', (SELECT count(*) FROM ranked),
        'top', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                       'place', r.place,
                       'name', public.study_buddy_first_name(u.raw_user_meta_data),
                       'emoji', p.avatar_emoji,
                       'color', p.avatar_color,
                       'invites', r.invites,
                       'me', r.inviter = me
                   ) ORDER BY r.place)
            FROM ranked r
            JOIN auth.users u ON u.id = r.inviter
            LEFT JOIN public.profiles p ON p.user_id = r.inviter
            WHERE r.place <= 10
        ), '[]'::jsonb),
        'me', jsonb_build_object(
            'place', (SELECT r.place FROM ranked r WHERE r.inviter = me),
            'invites', coalesce((SELECT r.invites FROM ranked r WHERE r.inviter = me), 0),
            -- New people who joined from my link during the contest but haven't put a course on Cohort yet.
            -- None once it's over: they can't count anymore.
            'waiting', CASE WHEN is_final THEN 0 ELSE (
                SELECT count(*) FROM public.invite_joins j
                JOIN auth.users invitee ON invitee.id = j.invitee
                WHERE j.inviter = me
                  AND invitee.created_at >= contest.starts_at
                  AND NOT public.is_tagged_email(invitee.email)
                  AND j.joined_at >= contest.starts_at AND j.joined_at < contest.ends_at
                  AND j.counted_at IS NULL
            ) END
        )
    ) INTO result;
    RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.invite_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_board() TO authenticated;

COMMIT;
