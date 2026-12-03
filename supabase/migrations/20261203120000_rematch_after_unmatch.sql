-- Study buddy: after an unmatch, the two people can be paired again in that course a day later.
-- Run after 20261201140000_study_buddy_inbox.sql. Safe to run twice.
--
-- Until now, two people who had ever been matched in a course were never paired in it again. In a small
-- class that used up the whole queue quickly, and an unmatch (often just "I'm done for now") worked like a
-- block for that course. Now:
-- - While you're matched with someone in a course, you still aren't paired with them a second time there.
-- - Once a chat ends, the two of you are skipped for each other in that course for 1 day, counted from when
--   it ended. One day and not one hour, because someone who unmatches and presses "Find another" the same
--   evening would otherwise most likely get the same person straight back.
-- - After that day you can be paired again. It's a new chat; the old one stays closed.
-- - Block is the "never again": blocked pairs are skipped in every course until the block is lifted. So
--   after an unblock the same 1 day rule applies (before, the course you'd chatted in stayed closed for good).
--
-- Everything else is the same as in 20261129120000_multiple_study_buddies.sql: 5 buddies per course, 3 new
-- ones per day. Change the 1 day here and in the wording ("for a day") in pages/StudyBuddy.tsx,
-- pages/Account.tsx and pages/Terms.tsx together.

-- "Find a buddy" button. Returns the new match, or null if you're now waiting.
-- CREATE OR REPLACE keeps the function's existing grants.
CREATE OR REPLACE FUNCTION public.find_study_buddy(p_course TEXT)
RETURNS public.study_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    max_active CONSTANT INT := 5;
    max_new_per_day CONSTANT INT := 3;
    rematch_after CONSTANT INTERVAL := INTERVAL '1 day';
    me UUID := auth.uid();
    c TEXT := coalesce(public.normalize_course(p_course), '');
    today DATE := public.study_buddy_today();
    other UUID;
    m public.study_matches;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF c = '' OR char_length(c) > 50 THEN
        RAISE EXCEPTION 'Pick a course first.';
    END IF;

    -- Only courses you're in: you need an upcoming deadline in it.
    -- deadlines.course is stored normalized, so it can be compared directly.
    IF NOT EXISTS (
        SELECT 1 FROM public.deadlines d
        WHERE d.user_id = me
          AND d.date >= today
          AND d.course = c
    ) THEN
        RAISE EXCEPTION 'You can only find a buddy in a course with an upcoming deadline on your calendar.';
    END IF;

    -- One matcher per course at a time, so two people clicking together can't both miss each other,
    -- and a double click can't go past the limits below
    PERFORM pg_advisory_xact_lock(hashtext('study_buddy:' || c));

    -- Waiting more than 2 weeks: the person has probably stopped checking, so drop them
    DELETE FROM public.study_requests WHERE created_at < now() - INTERVAL '14 days';

    IF (
        SELECT count(*) FROM public.study_matches
        WHERE course = c AND ended_at IS NULL AND me IN (user_a, user_b)
    ) >= max_active THEN
        RAISE EXCEPTION 'You have % study buddies in %, the most for one course. Unmatch one to find someone new.',
            max_active, c;
    END IF;

    -- The person who clicks is always user_a, so this counts only the matches you started
    IF (
        SELECT count(*) FROM public.study_matches
        WHERE course = c AND user_a = me
          AND (created_at AT TIME ZONE 'America/Edmonton')::date = today
    ) >= max_new_per_day THEN
        RAISE EXCEPTION 'You''ve found % new buddies in % today, the most for one day. Try again tomorrow.',
            max_new_per_day, c;
    END IF;

    -- Longest-waiting person in the course who is still in it, skipping anyone you're matched with
    -- in this course now or were until less than a day ago, and anyone either of you blocked
    SELECT r.user_id INTO other
    FROM public.study_requests r
    WHERE r.course = c
      AND r.user_id <> me
      AND NOT EXISTS (
          SELECT 1 FROM public.study_matches old
          WHERE old.course = c
            AND ((old.user_a = me AND old.user_b = r.user_id) OR (old.user_a = r.user_id AND old.user_b = me))
            AND (old.ended_at IS NULL OR old.ended_at > now() - rematch_after)
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.study_blocks b
          WHERE (b.blocker = me AND b.blocked = r.user_id) OR (b.blocker = r.user_id AND b.blocked = me)
      )
      AND EXISTS (
          SELECT 1 FROM public.deadlines d
          WHERE d.user_id = r.user_id
            AND d.date >= today
            AND d.course = c
      )
      -- They might have filled up here since they joined the queue
      AND (
          SELECT count(*) FROM public.study_matches cur
          WHERE cur.course = c AND cur.ended_at IS NULL AND r.user_id IN (cur.user_a, cur.user_b)
      ) < max_active
    ORDER BY r.created_at
    LIMIT 1;

    IF other IS NULL THEN
        INSERT INTO public.study_requests (user_id, course) VALUES (me, c)
        ON CONFLICT DO NOTHING;
        RETURN NULL;
    END IF;

    DELETE FROM public.study_requests WHERE course = c AND user_id IN (me, other);

    -- I opened it just now, so it's only unread for the other person
    INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name, user_a_read_at)
    SELECT c, a.id, b.id,
        public.study_buddy_first_name(a.raw_user_meta_data),
        public.study_buddy_first_name(b.raw_user_meta_data),
        now()
    FROM auth.users a, auth.users b
    WHERE a.id = me AND b.id = other
    RETURNING * INTO m;

    RETURN m;
END;
$$;
