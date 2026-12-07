-- One chat per person: study buddy matching skips anyone you already have an active chat with, as a buddy in
-- another course or as a friend. Run after 20261214110000_befriend_study_buddy.sql. Safe to run twice.
--
-- A friend link already opens the chat you have instead of making a second one (20261211100000_friends.sql), so
-- matching was the last way to end up with two chats with the same person. A second chat with someone you already
-- talk to also uses up a match you could spend meeting someone new. Chats that already exist twice are left as
-- they are.
--
-- The cost: two buddies in CMPUT 174 who also share MATH 100 can't invite each
-- other to a MATH 100 study group, because a group invitation needs a buddy match in that course.
--
-- This is a copy of find_study_buddy_in_course() from 20261203120000_rematch_after_unmatch.sql (where it was still
-- called find_study_buddy; 20261206130000_study_conversation_moderation.sql renamed it), with only the "One chat
-- per person" check added. This is now the newest copy: change matching rules here. find_study_buddy() stays the
-- wrapper that takes the lock.

BEGIN;

CREATE OR REPLACE FUNCTION public.find_study_buddy_in_course(p_course TEXT)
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
    -- in this course now or were until less than a day ago, anyone you already have a chat with (a buddy in
    -- another course, or a friend), and anyone either of you blocked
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
      -- One chat per person: already talking somewhere else, so this course's match goes to someone new
      AND NOT EXISTS (
          SELECT 1 FROM public.study_matches cur
          WHERE cur.ended_at IS NULL
            AND ((cur.user_a = me AND cur.user_b = r.user_id) OR (cur.user_a = r.user_id AND cur.user_b = me))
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

REVOKE EXECUTE ON FUNCTION public.find_study_buddy_in_course(TEXT) FROM PUBLIC, anon, authenticated;

COMMIT;
