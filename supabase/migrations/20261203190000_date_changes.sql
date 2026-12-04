-- Classmate date changes: when classmates move a date they got from the course library, the others are asked
-- if they want to move theirs too.
-- Run after 20261203180000_new_term.sql, and BEFORE deploying the frontend that goes with it. Safe to run twice.
--
-- A prof extends Assignment 3 by a week and says so in class. The students who were there fix their calendar;
-- everyone else still has the old date. Cohort can see that several people changed the same date the same
-- way, so it tells the rest: "3 classmates moved this from March 12 to March 19. Move mine / Keep mine."
--
-- A wrong suggestion is worse than none (someone who trusts a fake extension misses the real deadline), so
-- every rule below errs toward saying nothing:
--
--   Who takes part   Only people who added the course from the same library entry with "Use". Their copy of
--                    each date is linked to the entry's date (deadline_links). Dates typed in, imported from
--                    Canvas or read from someone's own upload are never linked: matching "Assignment 3" across
--                    separately read syllabi isn't reliable. The person who shared the entry doesn't take part.
--   A vote           Nobody votes. If your linked copy is on a different day than the library had, that's one
--                    vote for your day. One per person per date.
--   Which moves count  Only a move made by hand, and only if:
--                    - it was made more than a day after adding the course (fixing your own section's dates
--                      while setting up isn't news for anyone else),
--                    - both the old and the new day were still ahead when it was made (dragging something
--                      overdue to "tomorrow" is catching up, not an extension),
--                    - it wasn't made by pressing "Move mine", or after being shown that suggestion (people
--                      following a suggestion aren't more evidence for it).
--   How many         2 classmates for a move earlier (if it's wrong, you finish early). 3 for a move later (if
--                    it's wrong, you miss it).
--   "Keep mine"      Counts against: each one cancels one mover, until that person moves theirs after all.
--   Split dates      If classmates moved it to different days (two sections of one prof), nothing is suggested:
--                    one day must have at least 3 times as many movers as all the other days together.
--   Who is asked     Only someone whose copy is still on the library's day, isn't done, isn't a lab (labs are
--                    by section), and only for a new day that's today or later. At most one suggestion per date.
--   Never automatic  Nothing moves until the person presses "Move mine". Nobody sees who moved anything, only
--                    how many.
--
-- The same idea for a final exam's date, which most syllabi leave as "TBA": once classmates have typed it in,
-- the ones with no final on their calendar are asked "3 classmates added the final on April 20. Add it to mine?".
--   Who takes part   The same people: those who added the course from the same library entry.
--   A vote           A final exam in that course that the person typed in on the calendar themselves. Not one
--                    from the library, from their own upload, from a Canvas import, or a date given to an
--                    undated item while reviewing an upload (those are guesses). Someone with more than one
--                    final exam in the course doesn't count: we can't tell which is which.
--   What's an exam   Category "final", unless its name says it's something else: a final project,
--                    presentation, paper or lab exam (is_final_exam). Three people with "Final project" on
--                    April 10 must never become "the final is on April 10".
--   This term only   Someone takes part while they have a library date from the last 120 days or later, so a
--                    student from an earlier term (the same entry, shared again) is neither asked nor counted.
--   Which adds count The same three rules as for moves: more than a day after adding the course, added on or
--                    before the exam's day, and not added after being shown that suggestion.
--   How many         3 classmates on the same day, with "No thanks" counting against and the same 3-to-1 rule
--                    for split days (two sections of one prof write on different days).
--   Who is asked     Only someone with no final at all in that course, for a day that's today or later.
--   Never automatic  Nothing is added until the person presses "Add it". The card says to check Bear Tracks.
--
-- The same rules are written out for people in docs/how-it-works.md ("Classmate date changes").

-- One row per linked deadline. Nobody reads or writes it directly; the functions below do.
CREATE TABLE IF NOT EXISTS public.deadline_links (
    deadline_id UUID PRIMARY KEY REFERENCES public.deadlines (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    -- The library entry it came from. If the entry is removed, there's no class to compare with anymore.
    library_id UUID NOT NULL REFERENCES public.shared_syllabi (id) ON DELETE CASCADE,
    -- The entry's title and day for this item when it was copied. Together with library_id they name "the
    -- same item" for everyone who copied it, whatever each person renames or moves theirs to afterwards.
    title TEXT NOT NULL,
    orig_date DATE NOT NULL,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- When the deadline's day last changed to something other than orig_date. Null while it's on orig_date.
    moved_at TIMESTAMPTZ,
    -- The day last suggested to this person for this deadline
    seen_date DATE,
    -- Set when they moved to a day that had been suggested to them: that move isn't a vote
    followed_date DATE,
    -- The suggested day they said "Keep mine" to
    kept_date DATE,
    -- Using the same entry twice can't give one person two votes on one item
    CONSTRAINT deadline_links_one_each UNIQUE (user_id, library_id, title, orig_date)
);

CREATE INDEX IF NOT EXISTS deadline_links_item_idx ON public.deadline_links (library_id, title, orig_date);

ALTER TABLE public.deadline_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deadline_links FROM anon, authenticated;

-- Keeps moved_at and followed_date true whenever a linked deadline's day changes, however it was changed
-- (the popup, dragging, "Move mine").
CREATE OR REPLACE FUNCTION public.deadline_links_on_move()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.deadline_links l
    SET moved_at = CASE WHEN NEW.date = l.orig_date THEN NULL ELSE now() END,
        followed_date = CASE WHEN NEW.date = l.seen_date AND NEW.date <> l.orig_date THEN NEW.date ELSE NULL END
    WHERE l.deadline_id = NEW.id;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS deadline_links_on_move ON public.deadlines;
CREATE TRIGGER deadline_links_on_move
AFTER UPDATE OF date ON public.deadlines
FOR EACH ROW
WHEN (OLD.date IS DISTINCT FROM NEW.date)
EXECUTE FUNCTION public.deadline_links_on_move();

-- "2027-03-12" as a date, or null when it isn't a real day ("2027-02-31", "soon"). Anyone can write any JSON
-- into a library entry, and one bad date must not stop the rest from being linked.
CREATE OR REPLACE FUNCTION public.try_date(p_text TEXT)
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
    IF p_text IS NULL OR p_text !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RETURN NULL;
    END IF;
    RETURN p_text::date;
EXCEPTION WHEN others THEN
    RETURN NULL;
END;
$$;

-- The items of one library entry as rows: only the ones with a real title and day.
CREATE OR REPLACE FUNCTION public.library_items(p_library UUID)
RETURNS TABLE (course TEXT, title TEXT, item_date DATE)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT DISTINCT s.course, e->>'title', public.try_date(e->>'date')
    FROM public.shared_syllabi s
    CROSS JOIN LATERAL jsonb_array_elements(s.deadlines) AS e
    WHERE s.id = p_library
      AND jsonb_typeof(e) = 'object'
      AND btrim(coalesce(e->>'title', '')) <> ''
      AND public.try_date(e->>'date') IS NOT NULL;
$$;

-- Called after "Use" saves a library entry's deadlines: link each of my copies to the entry's item. Only copies
-- that still have the entry's exact title and day are linked, so something I changed in the review popup
-- before saving just doesn't take part. Returns how many were linked.
CREATE OR REPLACE FUNCTION public.link_library_deadlines(p_library UUID)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    linked INT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    -- Only someone counted as using the entry (use_shared_syllabus). That leaves out the person who shared it.
    IF NOT EXISTS (SELECT 1 FROM public.shared_syllabus_uses u WHERE u.syllabus_id = p_library AND u.user_id = me) THEN
        RETURN 0;
    END IF;

    INSERT INTO public.deadline_links (deadline_id, user_id, library_id, title, orig_date)
    SELECT DISTINCT ON (i.title, i.item_date) d.id, me, p_library, i.title, i.item_date
    FROM public.library_items(p_library) i
    JOIN public.deadlines d
      ON d.user_id = me AND NOT d.personal
     AND public.normalize_course(d.course) = i.course
     AND d.title = i.title AND d.date = i.item_date
    ORDER BY i.title, i.item_date, d.created_at, d.id
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS linked = ROW_COUNT;
    RETURN linked;
END;
$$;

-- The suggestions for one person right now. All the rules at the top of this file are here and nowhere else.
-- Not callable by app users: my_date_suggestions and follow_date_change go through it.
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
               o.kept_date, d.date AS now_date
        FROM mine m
        JOIN public.deadline_links o
          ON o.library_id = m.library_id AND o.title = m.title AND o.orig_date = m.orig_date
         AND o.user_id <> p_user
        JOIN public.deadlines d ON d.id = o.deadline_id AND d.user_id = o.user_id
        WHERE NOT d.personal
    ), votes AS (
        -- The moves that count (see "Which moves count")
        SELECT o.mine_id, o.user_id, o.now_date AS to_date
        FROM others o
        WHERE o.now_date <> o.orig_date
          AND o.moved_at IS NOT NULL
          AND o.moved_at >= o.linked_at + INTERVAL '24 hours'
          AND (o.moved_at AT TIME ZONE 'America/Edmonton')::date <= least(o.orig_date, o.now_date)
          AND o.followed_date IS DISTINCT FROM o.now_date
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

-- My suggestions, for the calendar. Remembers which day each one showed, so a move to that day afterwards is
-- known to be following the suggestion and isn't counted as one more vote for it.
CREATE OR REPLACE FUNCTION public.my_date_suggestions()
RETURNS TABLE (deadline_id UUID, from_date DATE, to_date DATE, movers INT)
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
    RETURN QUERY
    WITH found AS (
        SELECT * FROM public.date_suggestions_for(me)
    ), seen AS (
        UPDATE public.deadline_links l
        SET seen_date = f.to_date
        FROM found f
        WHERE l.deadline_id = f.deadline_id AND l.seen_date IS DISTINCT FROM f.to_date
    )
    SELECT f.deadline_id, f.from_date, f.to_date, f.movers FROM found f;
END;
$$;

-- "Move mine": move my deadline to the suggested day. Only while that suggestion still stands.
CREATE OR REPLACE FUNCTION public.follow_date_change(p_deadline UUID, p_date DATE)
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
    IF NOT EXISTS (
        SELECT 1 FROM public.date_suggestions_for(me) s WHERE s.deadline_id = p_deadline AND s.to_date = p_date
    ) THEN
        RAISE EXCEPTION 'That suggestion isn''t there anymore.';
    END IF;

    -- So the trigger knows this move follows a suggestion
    UPDATE public.deadline_links SET seen_date = p_date WHERE deadline_id = p_deadline AND user_id = me;
    BEGIN
        UPDATE public.deadlines SET date = p_date WHERE id = p_deadline AND user_id = me;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'That''s already on your calendar for that day.';
    END;
END;
$$;

-- "Keep mine": don't ask me about this day again, and count me against it.
CREATE OR REPLACE FUNCTION public.keep_my_date(p_deadline UUID, p_date DATE)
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
    UPDATE public.deadline_links SET kept_date = p_date WHERE deadline_id = p_deadline AND user_id = me;
END;
$$;

-- ---------------------------------------------------------------------------------------------------
-- A final exam date that classmates added
-- ---------------------------------------------------------------------------------------------------

-- Is this deadline a final exam you sit? Category "final", and not named like a final project, presentation,
-- paper, lab exam or a review session. Used for votes, for "has more than one" and for "already has one".
CREATE OR REPLACE FUNCTION public.is_final_exam(p_category TEXT, p_title TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT p_category = 'final'
       AND p_title !~* '\m(project|presentation|paper|report|essay|assignment|quiz|lab|review|practice|mock)\M';
$$;

-- What each person has been asked about a final, per library entry. Like deadline_links, only the functions
-- below touch it.
CREATE TABLE IF NOT EXISTS public.final_asks (
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    library_id UUID NOT NULL REFERENCES public.shared_syllabi (id) ON DELETE CASCADE,
    -- The day last suggested to this person, and when it was first suggested: a final they add on that day
    -- afterwards is following the suggestion, not a vote
    seen_date DATE,
    seen_at TIMESTAMPTZ,
    -- The suggested day they said "No thanks" to
    kept_date DATE,
    PRIMARY KEY (user_id, library_id)
);

ALTER TABLE public.final_asks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.final_asks FROM anon, authenticated;

-- The final exam dates to suggest to one person right now. Every rule for added finals is here and nowhere else.
CREATE OR REPLACE FUNCTION public.final_suggestions_for(p_user UUID, p_now TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (library_id UUID, course TEXT, to_date DATE, adders INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH mine AS (
        -- The library entries I take part in this term, where I have no final exam in the course
        SELECT DISTINCT l.library_id, s.course
        FROM public.deadline_links l
        JOIN public.shared_syllabi s ON s.id = l.library_id
        WHERE l.user_id = p_user
          AND l.orig_date >= (p_now AT TIME ZONE 'America/Edmonton')::date - 120
          AND NOT EXISTS (
              SELECT 1 FROM public.deadlines f
              WHERE f.user_id = p_user AND NOT f.personal AND public.is_final_exam(f.category, f.title)
                AND public.normalize_course(f.course) = s.course
          )
    ), classmates AS (
        -- Everyone else who takes part in them, and when they added the course
        SELECT m.library_id, m.course, o.user_id, min(o.linked_at) AS joined
        FROM mine m
        JOIN public.deadline_links o ON o.library_id = m.library_id AND o.user_id <> p_user
        WHERE o.orig_date >= (p_now AT TIME ZONE 'America/Edmonton')::date - 120
        GROUP BY m.library_id, m.course, o.user_id
    ), finals AS (
        -- Each classmate's final exam in the course, when they have exactly one
        SELECT c.library_id, c.user_id, c.joined,
               min(f.date) AS final_date, min(f.created_at) AS added_at,
               -- Typed in on the calendar: no syllabus sentence behind it, and not a copy from the library
               bool_and(f.source_text IS NULL AND NOT EXISTS (
                   SELECT 1 FROM public.deadline_links x WHERE x.deadline_id = f.id
               )) AS by_hand
        FROM classmates c
        JOIN public.deadlines f
          ON f.user_id = c.user_id AND NOT f.personal AND public.is_final_exam(f.category, f.title)
         AND public.normalize_course(f.course) = c.course
        GROUP BY c.library_id, c.user_id, c.joined
        HAVING count(*) = 1
    ), votes AS (
        SELECT f.library_id, f.user_id, f.final_date AS to_date
        FROM finals f
        LEFT JOIN public.final_asks a ON a.user_id = f.user_id AND a.library_id = f.library_id
        WHERE f.by_hand
          AND f.added_at >= f.joined + INTERVAL '24 hours'
          AND (f.added_at AT TIME ZONE 'America/Edmonton')::date <= f.final_date
          -- Added after being shown this very day: following, not a vote
          AND NOT coalesce(a.seen_date = f.final_date AND f.added_at >= a.seen_at, FALSE)
    ), tally AS (
        SELECT v.library_id, v.to_date, count(*)::int AS adders FROM votes v GROUP BY v.library_id, v.to_date
    ), totals AS (
        SELECT v.library_id, count(*)::int AS all_adders FROM votes v GROUP BY v.library_id
    ), against AS (
        -- "No thanks", from classmates who still don't have a final on that day
        SELECT c.library_id, a.kept_date, count(*)::int AS keepers
        FROM classmates c
        JOIN public.final_asks a ON a.user_id = c.user_id AND a.library_id = c.library_id
        WHERE a.kept_date IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM public.deadlines f
              WHERE f.user_id = c.user_id AND NOT f.personal AND public.is_final_exam(f.category, f.title)
                AND public.normalize_course(f.course) = c.course AND f.date = a.kept_date
          )
        GROUP BY c.library_id, a.kept_date
    )
    SELECT m.library_id, m.course, t.to_date, t.adders
    FROM mine m
    JOIN tally t ON t.library_id = m.library_id
    JOIN totals a ON a.library_id = m.library_id
    LEFT JOIN against k ON k.library_id = m.library_id AND k.kept_date = t.to_date
    LEFT JOIN public.final_asks me ON me.user_id = p_user AND me.library_id = m.library_id
    WHERE t.to_date >= (p_now AT TIME ZONE 'America/Edmonton')::date
      AND me.kept_date IS DISTINCT FROM t.to_date
      AND t.adders - coalesce(k.keepers, 0) >= 3
      AND (a.all_adders - t.adders) * 3 <= t.adders;
$$;

-- My final exam suggestions, for the calendar. Remembers what was shown and when (see final_asks).
CREATE OR REPLACE FUNCTION public.my_final_suggestions()
RETURNS TABLE (library_id UUID, course TEXT, to_date DATE, adders INT)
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
    RETURN QUERY
    WITH found AS (
        SELECT * FROM public.final_suggestions_for(me)
    ), seen AS (
        INSERT INTO public.final_asks AS a (user_id, library_id, seen_date, seen_at)
        SELECT me, f.library_id, f.to_date, now() FROM found f
        ON CONFLICT ON CONSTRAINT final_asks_pkey DO UPDATE
        SET seen_date = EXCLUDED.seen_date,
            -- Keep the first time this day was shown
            seen_at = CASE WHEN a.seen_date IS DISTINCT FROM EXCLUDED.seen_date THEN EXCLUDED.seen_at ELSE a.seen_at END
    )
    SELECT f.library_id, f.course, f.to_date, f.adders FROM found f;
END;
$$;

-- "Add it": put the final on my calendar on the suggested day, as "Final exam" with no time (the person adds
-- the start time from Bear Tracks). Only while that suggestion still stands. Returns the new deadline's id.
CREATE OR REPLACE FUNCTION public.add_suggested_final(p_library UUID, p_date DATE)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    v_course TEXT;
    new_id UUID;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    SELECT s.course INTO v_course
    FROM public.final_suggestions_for(me) s
    WHERE s.library_id = p_library AND s.to_date = p_date;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That suggestion isn''t there anymore.';
    END IF;

    -- Shown before it's added, so this add is known to follow the suggestion
    INSERT INTO public.final_asks AS a (user_id, library_id, seen_date, seen_at)
    VALUES (me, p_library, p_date, now())
    ON CONFLICT ON CONSTRAINT final_asks_pkey DO UPDATE
    SET seen_date = EXCLUDED.seen_date,
        seen_at = CASE WHEN a.seen_date IS DISTINCT FROM EXCLUDED.seen_date THEN EXCLUDED.seen_at ELSE a.seen_at END;

    BEGIN
        INSERT INTO public.deadlines (user_id, course, title, date, category, source_text)
        VALUES (me, v_course, 'Final exam', p_date, 'final', NULL)
        RETURNING id INTO new_id;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'That''s already on your calendar for that day.';
    END;
    RETURN new_id;
END;
$$;

-- "No thanks": don't ask me about this day again, and count me against it.
CREATE OR REPLACE FUNCTION public.skip_suggested_final(p_library UUID, p_date DATE)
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
    -- Only someone who takes part in that entry has a say
    IF NOT EXISTS (SELECT 1 FROM public.deadline_links l WHERE l.user_id = me AND l.library_id = p_library) THEN
        RETURN;
    END IF;
    INSERT INTO public.final_asks (user_id, library_id, kept_date)
    VALUES (me, p_library, p_date)
    ON CONFLICT ON CONSTRAINT final_asks_pkey DO UPDATE SET kept_date = EXCLUDED.kept_date;
END;
$$;

-- People who used a library entry before this existed: link the copies that still match the entry exactly.
-- A copy that already differs can't be told apart from one that was changed in the review popup, so it's left
-- out. linked_at is when they used the entry, so their later moves count like anyone's.
INSERT INTO public.deadline_links (deadline_id, user_id, library_id, title, orig_date, linked_at)
SELECT DISTINCT ON (u.user_id, u.syllabus_id, i.title, i.item_date)
       d.id, u.user_id, u.syllabus_id, i.title, i.item_date, u.created_at
FROM public.shared_syllabus_uses u
CROSS JOIN LATERAL public.library_items(u.syllabus_id) i
JOIN public.deadlines d
  ON d.user_id = u.user_id AND NOT d.personal
 AND public.normalize_course(d.course) = i.course
 AND d.title = i.title AND d.date = i.item_date
ORDER BY u.user_id, u.syllabus_id, i.title, i.item_date, d.created_at, d.id
ON CONFLICT DO NOTHING;

REVOKE EXECUTE ON FUNCTION public.deadline_links_on_move() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.try_date(TEXT) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.library_items(UUID) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.date_suggestions_for(UUID, TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.link_library_deadlines(UUID) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.my_date_suggestions() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.follow_date_change(UUID, DATE) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.keep_my_date(UUID, DATE) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.link_library_deadlines(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_date_suggestions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.follow_date_change(UUID, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.keep_my_date(UUID, DATE) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.is_final_exam(TEXT, TEXT) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.final_suggestions_for(UUID, TIMESTAMPTZ) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.my_final_suggestions() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.add_suggested_final(UUID, DATE) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.skip_suggested_final(UUID, DATE) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_final_suggestions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_suggested_final(UUID, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.skip_suggested_final(UUID, DATE) TO authenticated;
