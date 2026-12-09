-- The invite contest: whoever brings the most new people to Cohort with their invite link between January 4 and
-- February 4, 2027 (Edmonton) wins the prize. Run after 20261230150000_member_numbers_secret_badge.sql. Safe to run
-- twice.
--
-- From now on, accepting someone's invite link (accept_friend_link(), same as in 20261211100000_friends.sql) also
-- records who brought whom in invite_joins, once per person: the first link a person accepts is the one that
-- brought them. Nothing else changes about friends.
--
-- What counts for the contest (contest_invites(), the only place these rules live; the app only shows what
-- invite_board() returns):
-- - The new person's account was made during the contest (auth.users.created_at), so bringing back someone who
--   already had an account doesn't count. Every account is @ualberta.ca, so each one is a real student.
-- - They accepted your link during the contest, and put their first course on Cohort (a school deadline) before
--   it ended. That keeps it about people who actually use Cohort, and stops accounts made only to be counted.
-- - Team accounts (metrics_admins) can't win their own contest, so they're left off the board.
-- - Ties: whoever got to their number first is ahead.
-- The dates are invite_contest() here and CONTEST in frontend/src/lib/inviteContest.ts. Change both together.
--
-- Who sees what: the top 10 are shown to everyone logged in, by first name (or display name, through
-- study_buddy_first_name()) with their emoji picture, never their photo or email. That's a deliberate exception to
-- "names only to people you chat with", agreed for the contest. Everyone also sees their own count and place.
-- To contact the winner, the team looks up the email in the SQL Editor (docs/how-it-works.md, Invite contest).

BEGIN;

CREATE TABLE IF NOT EXISTS public.invite_joins (
    invitee UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    inviter UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (invitee <> inviter)
);
CREATE INDEX IF NOT EXISTS invite_joins_inviter_idx ON public.invite_joins (inviter);

-- Only through invite_board(): who brought whom isn't readable
ALTER TABLE public.invite_joins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invite_joins FROM PUBLIC, anon, authenticated;

-- Same as in 20261211100000_friends.sql, plus the invite_joins row when a new friend chat starts
CREATE OR REPLACE FUNCTION public.accept_friend_link(p_code TEXT)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    checked RECORD;
    new_match BIGINT;
    chat BIGINT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    -- Same lock as matching, blocking and groups, so a block or a second accept can't slip in between the
    -- checks and the insert, and the 50 can't be passed by accepting two links at once
    PERFORM public.lock_study_relationships();
    SELECT * INTO checked FROM public.friend_link_check(me, p_code);

    CASE checked.status
        WHEN 'already' THEN
            RETURN checked.conversation_id;
        WHEN 'mine' THEN
            RAISE EXCEPTION 'That''s your own link. Send it to a friend.';
        WHEN 'gone' THEN
            RAISE EXCEPTION 'This invite link doesn''t work anymore. Ask your friend for a new one.';
        WHEN 'you_full' THEN
            RAISE EXCEPTION 'You have % friends, the most at once. Remove one to add someone new.', public.max_friends();
        WHEN 'they_full' THEN
            RAISE EXCEPTION 'Your friend has % friends, the most at once.', public.max_friends();
        ELSE
            NULL;
    END CASE;

    -- I opened it just now, so it's only new for the person whose link it is
    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at)
    SELECT NULL, a.id, b.id,
        public.study_buddy_first_name(a.raw_user_meta_data),
        public.study_buddy_first_name(b.raw_user_meta_data),
        now()
    FROM auth.users a, auth.users b
    WHERE a.id = me AND b.id = checked.owner_id
    RETURNING id INTO new_match;

    -- The first link I accept is the one that brought me
    INSERT INTO public.invite_joins (invitee, inviter) VALUES (me, checked.owner_id)
    ON CONFLICT (invitee) DO NOTHING;

    SELECT id INTO chat FROM public.conversations WHERE match_id = new_match;
    RETURN chat;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.accept_friend_link(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_friend_link(TEXT) TO authenticated;

-- When the contest runs: midnight January 4 to midnight February 4, 2027, Edmonton time
CREATE OR REPLACE FUNCTION public.invite_contest()
RETURNS TABLE (starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT '2027-01-04 00:00'::timestamp AT TIME ZONE 'America/Edmonton',
           '2027-02-04 00:00'::timestamp AT TIME ZONE 'America/Edmonton';
$$;

-- Everyone's count, between the given times (the contest's, except in tests). counted_at: when their latest
-- invite started counting, for ties.
CREATE OR REPLACE FUNCTION public.contest_invites(p_start TIMESTAMPTZ, p_end TIMESTAMPTZ)
RETURNS TABLE (inviter UUID, invites INT, counted_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH counted AS (
        SELECT j.inviter,
               -- Counts once they've joined from the link and put a course on Cohort, whichever came last. NULL
               -- while they have no course (greatest() alone would skip the NULL and count them).
               CASE WHEN first_course.at IS NOT NULL THEN greatest(j.joined_at, first_course.at) END AS counted_at
        FROM public.invite_joins j
        CROSS JOIN LATERAL (
            SELECT min(d.created_at) AS at FROM public.deadlines d WHERE d.user_id = j.invitee AND NOT d.personal
        ) first_course
        JOIN auth.users invitee ON invitee.id = j.invitee
        WHERE invitee.created_at >= p_start
          AND j.joined_at >= p_start AND j.joined_at < p_end
          AND NOT EXISTS (SELECT 1 FROM public.metrics_admins t WHERE t.user_id = j.inviter)
    )
    SELECT c.inviter, count(*)::int, max(c.counted_at)
    FROM counted c
    WHERE c.counted_at IS NOT NULL AND c.counted_at < p_end
    GROUP BY c.inviter;
$$;

REVOKE EXECUTE ON FUNCTION public.contest_invites(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- What the contest page shows: the top 10, my place, and how many of my invites are still waiting on their first
-- course. One JSON object:
--   { starts_at, ends_at, inviters: how many people have at least one,
--     top: [{ place, name, emoji, color, invites, me }], me: { place (null with none), invites, waiting } }
CREATE OR REPLACE FUNCTION public.invite_board()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    contest RECORD;
    result JSONB;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    SELECT * INTO contest FROM public.invite_contest();

    WITH ranked AS (
        SELECT c.inviter, c.invites,
               row_number() OVER (ORDER BY c.invites DESC, c.counted_at, c.inviter)::int AS place
        FROM public.contest_invites(contest.starts_at, contest.ends_at) c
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
            -- New people who joined from my link during the contest but haven't put a course on Cohort yet
            'waiting', (
                SELECT count(*) FROM public.invite_joins j
                JOIN auth.users invitee ON invitee.id = j.invitee
                WHERE j.inviter = me
                  AND invitee.created_at >= contest.starts_at
                  AND j.joined_at >= contest.starts_at AND j.joined_at < contest.ends_at
                  AND NOT EXISTS (SELECT 1 FROM public.deadlines d WHERE d.user_id = j.invitee AND NOT d.personal)
            )
        )
    ) INTO result;
    RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.invite_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_board() TO authenticated;

COMMIT;
