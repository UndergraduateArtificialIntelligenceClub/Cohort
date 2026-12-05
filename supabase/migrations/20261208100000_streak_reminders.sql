-- The on-time streak in reminder pushes: "Keep your 9 in a row going." Run after 20261207100000_rewards.sql.
-- Safe to run twice.
--
-- The Edge Function claims what's due as before, then asks streaks_for() for the people getting a reminder or the
-- 9am list. It's a separate lookup so claim_due_notifications doesn't change; if this hasn't been run, the
-- function just sends the pushes without the line.
--
-- Same count as streakOf() in frontend/src/lib/rewards.ts: school deadlines in due order (date, then time with
-- no time last), skipping ones still to come that aren't ticked; a past one not ticked, or ticked late
-- (on_time()), starts it again. Two due at the same moment: the missed one counts first. Change both together.

CREATE OR REPLACE FUNCTION public.streaks_for(p_users UUID[], p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (user_id UUID, streak INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH decided AS (
        -- Newest first: the streak is how many on-time ones come before the first one that wasn't
        SELECT d.user_id,
               public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time) AS ok,
               row_number() OVER (
                   PARTITION BY d.user_id
                   ORDER BY d.date DESC, d.time DESC NULLS FIRST,
                            public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time) DESC
               ) AS n
        FROM public.deadlines d
        WHERE d.user_id = ANY (p_users)
          AND NOT d.personal
          AND (d.done OR d.date < (p_now AT TIME ZONE 'America/Edmonton')::date)
    )
    SELECT u.id,
           coalesce((SELECT min(x.n) - 1 FROM decided x WHERE x.user_id = u.id AND NOT x.ok),
                    (SELECT count(*) FROM decided x WHERE x.user_id = u.id))::int
    FROM unnest(p_users) AS u(id);
$$;

-- Only the Edge Function (service role) asks: it's other people's data
REVOKE EXECUTE ON FUNCTION public.streaks_for(UUID[], TIMESTAMPTZ) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.streaks_for(UUID[], TIMESTAMPTZ) TO service_role;
