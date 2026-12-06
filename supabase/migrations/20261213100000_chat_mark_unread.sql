-- Study buddy chat: "Mark unread" on someone else's message, like Discord and Slack.
-- Run after 20261212100000_chat_edit_delete.sql. Safe to run twice.
--
-- Moves my read marker back to just before that message, so the chat shows as unread from there: the dot in the
-- chat list, the unread count and the app badge (study_conversation_first_unread() in
-- 20261206120000_study_conversation_access.sql only counts other people's messages after the marker). Opening the
-- chat again and reaching the bottom marks it read the usual way (mark_study_conversation_read).
--
-- It never sends a push: the unread period it opens is recorded in study_conversation_alerts as already pushed
-- (20261206140000_study_conversation_notifications_metrics.sql), so pending_study_buddy_alerts() skips it. A new
-- message after that is a new period and is pushed as usual.
--
-- Only a message I can read (study_messages' read policy, through can_read_study_message()) from someone else.

CREATE OR REPLACE FUNCTION public.mark_study_message_unread(p_message_id BIGINT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    target public.study_messages;
    mine public.conversation_members;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    SELECT * INTO target FROM public.study_messages message
    WHERE message.id = p_message_id
      AND message.sender <> me
      AND public.can_read_study_message(message.conversation_id, message.position);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That message was not found.';
    END IF;

    -- The same locks as mark_study_conversation_read, so the two never cross
    PERFORM 1 FROM public.conversations chat WHERE chat.id = target.conversation_id FOR NO KEY UPDATE;
    SELECT * INTO mine FROM public.conversation_members
    WHERE conversation_id = target.conversation_id AND user_id = me AND left_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That message was not found.';
    END IF;

    UPDATE public.conversation_members
    SET read_message_position = greatest(target.position - 1, joined_after_position),
        -- A pair chat never opened counts as a new match; marking a message unread means it has been opened
        read_at = coalesce(read_at, now())
    WHERE id = mine.id;

    INSERT INTO public.study_conversation_alerts (conversation_id, user_id, member_id, unread_generation, alerted_at)
    VALUES (target.conversation_id, me, mine.id, mine.unread_generation, now())
    ON CONFLICT ON CONSTRAINT study_conversation_alerts_pkey DO UPDATE
    SET member_id = EXCLUDED.member_id,
        unread_generation = EXCLUDED.unread_generation,
        alerted_at = EXCLUDED.alerted_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_study_message_unread(BIGINT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.mark_study_message_unread(BIGINT) TO authenticated;
