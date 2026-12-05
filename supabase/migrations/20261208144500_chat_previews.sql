-- Study buddy chat: name GIFs and files in the chat list and in reports, now that group chats (#137) are on main.
-- Run after 20261208144000_chat_files.sql. Safe to run twice.
--
-- A GIF or a file has no text, so before this the chat list showed it as "Sent a GIF or file" and a report's copy
-- of the chat had an empty line where it was. Three functions from the group chat migrations change, and nothing
-- else in them:
-- - my_study_conversations() (newest copy was 20261206120000_study_conversation_access.sql): last_body is
--   study_message_preview(), so the list says "GIF" or "📎 notes.pdf".
-- - report_study_buddy() and report_study_group_message() (newest copies were
--   20261206130000_study_conversation_moderation.sql): each copied message also keeps its gif_id, file_name and
--   file_path, so the team can see the GIF or open the file that was reported.

CREATE OR REPLACE FUNCTION public.my_study_conversations()
RETURNS TABLE (
    conversation_id BIGINT, kind TEXT, match_id BIGINT, course TEXT, label TEXT,
    created_at TIMESTAMPTZ, opened_at TIMESTAMPTZ, owner_id UUID,
    can_manage BOOLEAN, can_send BOOLEAN, member_count INT,
    last_body TEXT, last_from_me BOOLEAN, last_at TIMESTAMPTZ, last_message_id BIGINT, last_position BIGINT,
    unread BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT chat.id, chat.kind, chat.match_id, chat.course,
           CASE WHEN chat.kind = 'group' THEN public.study_group_label(chat.course, chat.title)
                WHEN pair.user_a = auth.uid() THEN pair.user_b_name ELSE pair.user_a_name END,
           chat.created_at, chat.opened_at, chat.owner_id,
           coalesce(chat.owner_id = auth.uid(), false),
           chat.kind = 'pair' OR (chat.opened_at IS NOT NULL AND members.total >= 2),
           members.total,
           public.study_message_preview(last_msg.body, last_msg.gif_id, last_msg.file_name),
           last_msg.sender = auth.uid(), last_msg.created_at,
           last_msg.id, last_msg.position,
           public.study_conversation_first_unread(
               auth.uid(), chat.id, chat.kind, mine.joined_after_position,
               mine.read_at, mine.read_message_position, chat.created_at
           ) IS NOT NULL
    FROM public.conversation_members mine
    JOIN public.conversations chat ON chat.id = mine.conversation_id
    LEFT JOIN public.study_matches pair ON pair.id = chat.match_id
    CROSS JOIN LATERAL (
        SELECT count(*)::int AS total FROM public.conversation_members member
        WHERE member.conversation_id = chat.id AND member.left_at IS NULL
    ) members
    LEFT JOIN LATERAL (
        SELECT msg.id, msg.body, msg.gif_id, msg.file_name, msg.sender, msg.created_at, msg.position
        FROM public.study_messages msg
        WHERE msg.conversation_id = chat.id AND msg.position > mine.joined_after_position
        ORDER BY msg.position DESC LIMIT 1
    ) last_msg ON true
    WHERE mine.user_id = auth.uid() AND mine.left_at IS NULL
      AND (chat.kind = 'group' OR pair.ended_at IS NULL)
    ORDER BY coalesce(last_msg.created_at, chat.created_at) DESC, chat.id DESC;
$$;

-- Existing pair reports keep the latest 100 messages and always block the reported buddy.
CREATE OR REPLACE FUNCTION public.report_study_buddy(p_match_id BIGINT, p_reason TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    reason TEXT := btrim(coalesce(p_reason, ''));
    pair public.study_matches;
    conversation BIGINT;
    other UUID;
    other_name TEXT;
    chat JSONB;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF reason = '' THEN
        RAISE EXCEPTION 'Say what happened first.';
    END IF;
    IF char_length(reason) > 1000 THEN
        RAISE EXCEPTION 'Keep it under 1000 characters.';
    END IF;

    PERFORM public.lock_study_relationships();
    SELECT * INTO pair FROM public.study_matches
    WHERE id = p_match_id AND me IN (user_a, user_b);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That chat was not found.';
    END IF;

    SELECT id INTO conversation FROM public.conversations WHERE match_id = p_match_id FOR NO KEY UPDATE;
    IF pair.user_a = me THEN
        other := pair.user_b;
        other_name := pair.user_b_name;
    ELSE
        other := pair.user_a;
        other_name := pair.user_a_name;
    END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'from', CASE WHEN recent.sender = me THEN 'reporter' ELSE 'reported' END,
               'body', recent.body,
               'gif_id', recent.gif_id,
               'file_name', recent.file_name,
               'file_path', recent.file_path,
               'at', recent.created_at
           ) ORDER BY recent.position), '[]'::jsonb)
    INTO chat
    FROM (
        SELECT sender, body, gif_id, file_name, file_path, created_at, position FROM public.study_messages
        WHERE conversation_id = conversation
        ORDER BY position DESC
        LIMIT 100
    ) recent;

    INSERT INTO public.study_buddy_reports
        (match_id, conversation_id, course, reported_by, reporter_email, reported_user, reported_email,
         reported_name, reported_bio, reason, messages)
    VALUES (
        pair.id, conversation, pair.course, me, (SELECT email FROM auth.users WHERE id = me),
        other, (SELECT email FROM auth.users WHERE id = other), other_name,
        nullif((SELECT bio FROM public.profiles WHERE user_id = other), ''), reason, chat
    )
    ON CONFLICT (match_id, reported_by) DO UPDATE
    SET conversation_id = EXCLUDED.conversation_id, reason = EXCLUDED.reason, messages = EXCLUDED.messages,
        reported_bio = EXCLUDED.reported_bio, created_at = now(), reviewed_at = NULL, review_note = NULL;

    PERFORM public.block_study_account(me, other);
END;
$$;

CREATE OR REPLACE FUNCTION public.report_study_group_message(
    p_conversation_id BIGINT, p_message_id BIGINT, p_reason TEXT, p_block BOOLEAN DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    reason TEXT := btrim(coalesce(p_reason, ''));
    group_course TEXT;
    target public.study_messages;
    chat JSONB;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF reason = '' THEN
        RAISE EXCEPTION 'Say what happened first.';
    END IF;
    IF char_length(reason) > 1000 THEN
        RAISE EXCEPTION 'Keep it under 1000 characters.';
    END IF;

    PERFORM public.lock_study_relationships();
    SELECT course INTO group_course FROM public.conversations
    WHERE id = p_conversation_id AND kind = 'group'
    FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That message was not found.';
    END IF;

    SELECT * INTO target FROM public.study_messages message
    WHERE message.id = p_message_id AND message.conversation_id = p_conversation_id
      AND message.sender <> me
      AND public.study_conversation_message_visible(p_conversation_id, message.position, me);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That message was not found.';
    END IF;

    -- Select only from messages visible to the reporter, keeping two on either side.
    SELECT jsonb_agg(jsonb_build_object(
               'id', context.id,
               'from', CASE context.sender WHEN me THEN 'reporter' WHEN target.sender THEN 'reported' ELSE 'member' END,
               'body', context.body,
               'gif_id', context.gif_id,
               'file_name', context.file_name,
               'file_path', context.file_path,
               'at', context.created_at
           ) ORDER BY context.position)
    INTO chat
    FROM (
        (SELECT id, sender, body, gif_id, file_name, file_path, created_at, position
         FROM public.study_messages message
         WHERE message.conversation_id = p_conversation_id AND message.position < target.position
           AND public.study_conversation_message_visible(p_conversation_id, message.position, me)
         ORDER BY message.position DESC LIMIT 2)
        UNION ALL
        SELECT target.id, target.sender, target.body, target.gif_id, target.file_name, target.file_path,
               target.created_at, target.position
        UNION ALL
        (SELECT id, sender, body, gif_id, file_name, file_path, created_at, position
         FROM public.study_messages message
         WHERE message.conversation_id = p_conversation_id AND message.position > target.position
           AND public.study_conversation_message_visible(p_conversation_id, message.position, me)
         ORDER BY message.position LIMIT 2)
    ) context;

    INSERT INTO public.study_buddy_reports
        (conversation_id, message_id, course, reported_by, reporter_email, reported_user, reported_email,
         reported_name, reported_bio, reason, messages)
    SELECT p_conversation_id, target.id, group_course, me, (SELECT email FROM auth.users WHERE id = me),
        account.id, account.email, public.study_buddy_first_name(account.raw_user_meta_data),
        nullif(profile.bio, ''), reason, chat
    FROM auth.users account
    LEFT JOIN public.profiles profile ON profile.user_id = account.id
    WHERE account.id = target.sender
    ON CONFLICT (conversation_id, message_id, reported_by) WHERE match_id IS NULL DO UPDATE
    SET reason = EXCLUDED.reason, messages = EXCLUDED.messages, reported_bio = EXCLUDED.reported_bio,
        created_at = now(), reviewed_at = NULL, review_note = NULL;

    IF p_block THEN
        PERFORM public.block_study_account(me, target.sender);
    END IF;
END;
$$;
