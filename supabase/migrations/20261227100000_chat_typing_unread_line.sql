-- Classmates chat redesign: "Ada is typing…" and the "New messages" line. Run after
-- 20261226100000_stuck_stickers.sql. Safe to run twice.
--
-- Typing. Saying "I'm typing" every few seconds through the database would cost a write per person typing, so it
-- goes person to person over Realtime Broadcast instead, on a private channel per open chat, "chat:<conversation
-- id>" (lib/typing.ts). The database is only asked once, when the app joins the channel (and again when its login
-- token renews): the two policies below. Hearing who is typing needs the same thing as reading the chat (an active
-- member, can_read_study_conversation()); saying it needs the same thing as sending a message
-- (can_send_study_message()), so an ended pair chat or a group waiting for a second member stays quiet.
-- What goes on the channel is only the sender's user id, never what they're typing (CLAUDE.md, "Live updates").
-- The everyday pings still go over "user:<id>" (20261221100000_live_pings.sql), which nobody can send on from the
-- app: the INSERT policy here only covers "chat:" channels.
--
-- New messages. my_first_unread_position() says where the "New messages" line goes when a chat opens: the first
-- message that made it unread, by the same rule as the dot in the chat list and the badge
-- (study_conversation_first_unread() in 20261206120000_study_conversation_access.sql, which "Mark unread" moves too).
-- Only your own read marker, never anyone else's.

BEGIN;

-- The conversation a "chat:<id>" channel is for, or NULL for any other channel name
CREATE OR REPLACE FUNCTION public.chat_topic_conversation(p_topic TEXT)
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE WHEN p_topic ~ '^chat:[1-9][0-9]{0,17}$' THEN substr(p_topic, 6)::BIGINT END;
$$;

DROP POLICY IF EXISTS "Chat members hear who is typing" ON realtime.messages;
CREATE POLICY "Chat members hear who is typing" ON realtime.messages
FOR SELECT TO authenticated
USING (
    realtime.messages.extension = 'broadcast'
    AND public.can_read_study_conversation(public.chat_topic_conversation((SELECT realtime.topic())))
);

DROP POLICY IF EXISTS "Chat members say they are typing" ON realtime.messages;
CREATE POLICY "Chat members say they are typing" ON realtime.messages
FOR INSERT TO authenticated
WITH CHECK (
    realtime.messages.extension = 'broadcast'
    AND public.can_send_study_message(public.chat_topic_conversation((SELECT realtime.topic())))
);

-- The position of the first message that makes this chat unread for me, or NULL when it's read. Reuses
-- study_conversation_first_unread(), which returns when that message was sent: the first message from someone
-- else after my read marker sent at or after that moment is the one it found (any earlier one would have been
-- found instead).
CREATE OR REPLACE FUNCTION public.my_first_unread_position(p_conversation_id BIGINT)
RETURNS BIGINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT (
        SELECT msg.position FROM public.study_messages msg
        WHERE msg.conversation_id = chat.id AND msg.sender <> member.user_id
          AND msg.position > greatest(member.joined_after_position, coalesce(member.read_message_position, 0))
          AND msg.created_at >= since.unread_since
        ORDER BY msg.position
        LIMIT 1
    )
    FROM public.conversation_members member
    JOIN public.conversations chat ON chat.id = member.conversation_id
    CROSS JOIN LATERAL public.study_conversation_first_unread(
        member.user_id, chat.id, chat.kind, member.joined_after_position,
        member.read_at, member.read_message_position, chat.created_at
    ) since (unread_since)
    WHERE member.conversation_id = p_conversation_id AND member.user_id = auth.uid() AND member.left_at IS NULL;
$$;

REVOKE EXECUTE ON FUNCTION public.my_first_unread_position(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_first_unread_position(BIGINT) TO authenticated;

COMMIT;
