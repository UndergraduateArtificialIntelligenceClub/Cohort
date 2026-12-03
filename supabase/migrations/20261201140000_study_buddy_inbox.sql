-- Study buddy inbox: each of my active chats with its last message and whether it's unread.
-- Run after 20261201130000_unblock_study_buddy.sql. Safe to run twice.
--
-- The study buddy page used to list buddies as bare name buttons, so the only sign of a new message was the
-- total on the nav badge. Now each chat is a row with a preview, a time and an unread dot, like a messaging app.
--
-- "Unread" is the same rule as study_buddy_unread_for (the nav and app icon badge): a match I haven't opened
-- yet, or a message from them since I last opened the chat. The preview is only shown inside the app;
-- notifications still never show message text.

CREATE OR REPLACE FUNCTION public.my_study_chats()
RETURNS TABLE (
    id BIGINT,
    course TEXT,
    user_a UUID,
    user_b UUID,
    user_a_name TEXT,
    user_b_name TEXT,
    ended_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ,
    -- The last message, cut short since the row only shows one line. Null if nobody has written yet.
    last_body TEXT,
    last_from_me BOOLEAN,
    last_at TIMESTAMPTZ,
    unread BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        m.id,
        m.course,
        m.user_a,
        m.user_b,
        m.user_a_name,
        m.user_b_name,
        m.ended_at,
        m.created_at,
        left(last_msg.body, 140),
        last_msg.sender = (SELECT auth.uid()),
        last_msg.created_at,
        (
            mine.read_at IS NULL
            OR EXISTS (
                SELECT 1 FROM public.study_messages msg
                WHERE msg.match_id = m.id AND msg.sender <> (SELECT auth.uid()) AND msg.created_at > mine.read_at
            )
        )
    FROM public.study_matches m
    CROSS JOIN LATERAL (
        SELECT CASE WHEN m.user_a = (SELECT auth.uid()) THEN m.user_a_read_at ELSE m.user_b_read_at END AS read_at
    ) mine
    LEFT JOIN LATERAL (
        SELECT msg.body, msg.sender, msg.created_at
        FROM public.study_messages msg
        WHERE msg.match_id = m.id
        ORDER BY msg.created_at DESC, msg.id DESC
        LIMIT 1
    ) last_msg ON true
    WHERE m.ended_at IS NULL
      AND (SELECT auth.uid()) IN (m.user_a, m.user_b)
    -- Most recent activity first: the last message, or when we matched if nobody has written yet
    ORDER BY coalesce(last_msg.created_at, m.created_at) DESC;
$$;

REVOKE EXECUTE ON FUNCTION public.my_study_chats() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_study_chats() TO authenticated;
