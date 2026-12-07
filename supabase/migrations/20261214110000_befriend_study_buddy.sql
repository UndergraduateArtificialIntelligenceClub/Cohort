-- "Add as friend" from a study buddy chat. Run after 20261214100000_chat_pins.sql. Safe to run twice.
--
-- A course study buddy chat turns into a friend chat when both people ask: one presses "Add as friend" in the
-- chat's options, the other sees "Ada wants to add you as a friend" in the chat and presses Add friend too.
-- Both have to ask, because it changes the other person's chat list as well and counts toward their friends.
--
-- Nothing is copied. The same chat (messages, reads, pins) gets course NULL, which is the only marker of a friend
-- chat (20261211100000_friends.sql), so for both people it:
-- - moves from the course to Friends, and stays open after the course is over;
-- - frees one of the 5 buddy slots in that course (find_study_buddy_in_course() counts course = c);
-- - no longer counts for that course's study groups, like every friend (seats and invitations compare course
--   codes). Groups they're already in together aren't touched.
-- It counts toward public.max_friends() for both, checked when the second person asks.
--
-- Rules:
-- - Only an active course chat you're in.
-- - Already friends in another chat (from an invite link): nothing changes, and the app opens that chat.
-- - A request stays until the other person asks too, either cancels it, or the chat ends (rows are only read
--   while the chat is active). The other person sees it in the chat and the chat list, and gets a push
--   (20261214130000_friend_request_notifications.sql).

BEGIN;

CREATE TABLE IF NOT EXISTS public.study_friend_requests (
    match_id BIGINT NOT NULL REFERENCES public.study_matches (id) ON DELETE CASCADE,
    from_user UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, from_user)
);

-- Only through the functions below
ALTER TABLE public.study_friend_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.study_friend_requests FROM PUBLIC, anon, authenticated;

-- Requests in my active course chats: which chat, and whether I asked or they did
CREATE OR REPLACE FUNCTION public.my_study_friend_requests()
RETURNS TABLE (match_id BIGINT, from_me BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT r.match_id, r.from_user = auth.uid()
    FROM public.study_friend_requests r
    JOIN public.study_matches m ON m.id = r.match_id
    WHERE auth.uid() IN (m.user_a, m.user_b)
      AND r.from_user IN (m.user_a, m.user_b)
      AND m.ended_at IS NULL
      AND m.course IS NOT NULL;
$$;

-- Add as friend. status: asked (waiting for them), friends (this chat is a friend chat now), already (we're friends
-- in another chat: conversation_id). conversation_id is the friend chat for friends and already.
CREATE OR REPLACE FUNCTION public.befriend_study_buddy(p_match_id BIGINT)
RETURNS TABLE (status TEXT, conversation_id BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    pair public.study_matches;
    other UUID;
    chat BIGINT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    -- Same lock as matching, friend links, blocking and groups, so a block, an unmatch or a second request can't
    -- slip in between the checks and the change, and two at once can't pass the friend limit
    PERFORM public.lock_study_relationships();

    SELECT * INTO pair FROM public.study_matches m
    WHERE m.id = p_match_id AND me IN (m.user_a, m.user_b) AND m.ended_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This chat has ended.';
    END IF;
    IF pair.course IS NULL THEN
        -- Already a friend chat (the other person's request finished it a moment ago)
        RETURN QUERY SELECT 'friends'::TEXT, c.id FROM public.conversations c WHERE c.match_id = pair.id;
        RETURN;
    END IF;
    other := CASE WHEN pair.user_a = me THEN pair.user_b ELSE pair.user_a END;

    SELECT c.id INTO chat
    FROM public.study_matches m
    JOIN public.conversations c ON c.match_id = m.id
    WHERE m.course IS NULL AND m.ended_at IS NULL
      AND ((m.user_a = me AND m.user_b = other) OR (m.user_a = other AND m.user_b = me))
    LIMIT 1;
    IF chat IS NOT NULL THEN
        RETURN QUERY SELECT 'already'::TEXT, chat;
        RETURN;
    END IF;

    INSERT INTO public.study_friend_requests (match_id, from_user)
    VALUES (pair.id, me)
    ON CONFLICT (match_id, from_user) DO NOTHING;

    IF NOT EXISTS (
        SELECT 1 FROM public.study_friend_requests r WHERE r.match_id = pair.id AND r.from_user = other
    ) THEN
        -- Their chat shows the request straight away
        PERFORM public.refresh_study_conversations(ARRAY[me, other]);
        RETURN QUERY SELECT 'asked'::TEXT, NULL::BIGINT;
        RETURN;
    END IF;

    -- Both asked
    IF (SELECT count(*) FROM public.study_matches m
        WHERE m.course IS NULL AND m.ended_at IS NULL AND me IN (m.user_a, m.user_b)) >= public.max_friends() THEN
        RAISE EXCEPTION 'You have % friends, the most at once. Remove one to add someone new.', public.max_friends();
    END IF;
    IF (SELECT count(*) FROM public.study_matches m
        WHERE m.course IS NULL AND m.ended_at IS NULL AND other IN (m.user_a, m.user_b)) >= public.max_friends() THEN
        RAISE EXCEPTION 'Your buddy has % friends, the most at once.', public.max_friends();
    END IF;

    UPDATE public.study_matches SET course = NULL WHERE id = pair.id;
    UPDATE public.conversations c SET course = NULL WHERE c.match_id = pair.id RETURNING c.id INTO chat;
    DELETE FROM public.study_friend_requests r WHERE r.match_id = pair.id;
    PERFORM public.refresh_study_conversations(ARRAY[me, other]);
    RETURN QUERY SELECT 'friends'::TEXT, chat;
END;
$$;

-- Take back my request
CREATE OR REPLACE FUNCTION public.cancel_study_friend_request(p_match_id BIGINT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    pair public.study_matches;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    SELECT * INTO pair FROM public.study_matches m WHERE m.id = p_match_id AND me IN (m.user_a, m.user_b);
    IF NOT FOUND THEN
        RETURN;
    END IF;
    DELETE FROM public.study_friend_requests r WHERE r.match_id = pair.id AND r.from_user = me;
    PERFORM public.refresh_study_conversations(ARRAY[pair.user_a, pair.user_b]);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.my_study_friend_requests(), public.befriend_study_buddy(BIGINT),
    public.cancel_study_friend_request(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_study_friend_requests(), public.befriend_study_buddy(BIGINT),
    public.cancel_study_friend_request(BIGINT) TO authenticated;

COMMIT;
