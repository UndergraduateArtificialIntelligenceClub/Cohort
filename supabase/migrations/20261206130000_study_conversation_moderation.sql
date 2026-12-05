-- Preserve pair reports and support message reports, account-wide blocking and unmatching in study groups (#137).
-- Evidence keeps its source IDs after normal conversation and account deletion.

BEGIN;

ALTER TABLE public.study_buddy_reports
    ADD COLUMN IF NOT EXISTS conversation_id BIGINT,
    ADD COLUMN IF NOT EXISTS message_id BIGINT,
    ALTER COLUMN match_id DROP NOT NULL;

UPDATE public.study_buddy_reports report
SET conversation_id = conversation.id
FROM public.conversations conversation
WHERE report.match_id = conversation.match_id AND report.conversation_id IS NULL;

ALTER TABLE public.study_buddy_reports DROP CONSTRAINT IF EXISTS study_buddy_reports_source_check;
ALTER TABLE public.study_buddy_reports ADD CONSTRAINT study_buddy_reports_source_check CHECK (
    (match_id IS NOT NULL AND message_id IS NULL)
    OR (match_id IS NULL AND conversation_id IS NOT NULL AND message_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS study_buddy_reports_message_reporter_idx
    ON public.study_buddy_reports (conversation_id, message_id, reported_by)
    WHERE match_id IS NULL;

-- Serialize matching with blocks while keeping the current queue, limits and rematch rules.
DO $$
BEGIN
    IF to_regprocedure('public.find_study_buddy_in_course(text)') IS NULL THEN
        ALTER FUNCTION public.find_study_buddy(TEXT) RENAME TO find_study_buddy_in_course;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.find_study_buddy(p_course TEXT)
RETURNS public.study_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.lock_study_relationships();
    RETURN public.find_study_buddy_in_course(p_course);
END;
$$;

CREATE OR REPLACE FUNCTION public.end_study_match(p_match_id BIGINT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    ended_match public.study_matches;
BEGIN
    PERFORM public.lock_study_relationships();
    -- Sends take this same conversation lock before checking whether a pair has ended.
    PERFORM conversation.id
    FROM public.conversations conversation
    JOIN public.study_matches pair ON pair.id = conversation.match_id
    WHERE pair.id = p_match_id AND pair.ended_at IS NULL AND me IN (pair.user_a, pair.user_b)
    FOR NO KEY UPDATE OF conversation;

    UPDATE public.study_matches pair
    SET ended_at = clock_timestamp()
    WHERE pair.id = p_match_id AND pair.ended_at IS NULL AND me IN (pair.user_a, pair.user_b)
    RETURNING pair.* INTO ended_match;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    -- Accepted members keep their seats. An invitation still requires a same-course match.
    UPDATE public.study_group_invites invite
    SET status = 'ineligible', decided_at = clock_timestamp()
    FROM public.conversations conversation
    WHERE invite.conversation_id = conversation.id AND conversation.course = ended_match.course
      AND invite.status = 'pending' AND invite.expires_at > clock_timestamp()
      AND ((invite.inviter_id = ended_match.user_a AND invite.invitee_id = ended_match.user_b)
        OR (invite.inviter_id = ended_match.user_b AND invite.invitee_id = ended_match.user_a))
      AND NOT public.study_group_invitee_eligible(
          invite.inviter_id, conversation.course, conversation.id, invite.invitee_id
      );
END;
$$;

CREATE OR REPLACE FUNCTION public.block_study_account(p_blocker UUID, p_blocked UUID)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    shared_group BIGINT;
    decision_time TIMESTAMPTZ;
BEGIN
    PERFORM public.lock_study_relationships();

    INSERT INTO public.study_blocks (blocker, blocked) VALUES (p_blocker, p_blocked)
    ON CONFLICT DO NOTHING;

    PERFORM conversation.id
    FROM public.conversations conversation
    JOIN public.study_matches pair ON pair.id = conversation.match_id
    WHERE pair.ended_at IS NULL
      AND ((pair.user_a = p_blocker AND pair.user_b = p_blocked)
        OR (pair.user_a = p_blocked AND pair.user_b = p_blocker))
    ORDER BY conversation.id
    FOR NO KEY UPDATE OF conversation;

    decision_time := clock_timestamp();
    UPDATE public.study_matches pair
    SET ended_at = decision_time
    WHERE pair.ended_at IS NULL
      AND ((pair.user_a = p_blocker AND pair.user_b = p_blocked)
        OR (pair.user_a = p_blocked AND pair.user_b = p_blocker));

    FOR shared_group IN
        SELECT mine.conversation_id
        FROM public.conversation_members mine
        JOIN public.conversations conversation ON conversation.id = mine.conversation_id
        JOIN public.conversation_members theirs ON theirs.conversation_id = conversation.id
        WHERE conversation.kind = 'group'
          AND mine.user_id = p_blocker AND mine.left_at IS NULL
          AND theirs.user_id = p_blocked AND theirs.left_at IS NULL
        ORDER BY mine.conversation_id
    LOOP
        PERFORM public.leave_study_group_member(shared_group, p_blocker);
    END LOOP;

    -- An outstanding invitation cannot reunite the pair. When both people have pending
    -- invitations from a third person, release the blocker's seat.
    UPDATE public.study_group_invites invite
    SET status = 'ineligible', decided_at = decision_time
    WHERE invite.status = 'pending' AND invite.expires_at > decision_time
      AND invite.invitee_id IN (p_blocker, p_blocked)
      AND (
          invite.inviter_id = CASE WHEN invite.invitee_id = p_blocker THEN p_blocked ELSE p_blocker END
          OR EXISTS (
              SELECT 1 FROM public.conversation_members member
              WHERE member.conversation_id = invite.conversation_id AND member.left_at IS NULL
                AND member.user_id = CASE WHEN invite.invitee_id = p_blocker THEN p_blocked ELSE p_blocker END
          )
          OR (invite.invitee_id = p_blocker AND EXISTS (
              SELECT 1 FROM public.study_group_invites other_invite
              WHERE other_invite.conversation_id = invite.conversation_id AND other_invite.invitee_id = p_blocked
                AND other_invite.status = 'pending' AND other_invite.expires_at > decision_time
          ))
      );
END;
$$;

CREATE OR REPLACE FUNCTION public.block_study_buddy(p_match_id BIGINT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    other UUID;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    PERFORM public.lock_study_relationships();
    SELECT CASE WHEN user_a = me THEN user_b ELSE user_a END INTO other
    FROM public.study_matches
    WHERE id = p_match_id AND me IN (user_a, user_b);
    IF other IS NULL THEN
        RAISE EXCEPTION 'That chat was not found.';
    END IF;

    PERFORM public.block_study_account(me, other);
END;
$$;

CREATE OR REPLACE FUNCTION public.block_study_group_member(p_conversation_id BIGINT, p_user_id UUID)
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

    PERFORM public.lock_study_relationships();
    IF p_user_id IS NULL OR p_user_id = me OR NOT EXISTS (
        SELECT 1 FROM public.conversations conversation
        JOIN public.conversation_members member ON member.conversation_id = conversation.id
        WHERE conversation.id = p_conversation_id AND conversation.kind = 'group'
          AND member.left_at IS NULL AND member.user_id IN (me, p_user_id)
        HAVING count(*) = 2
    ) THEN
        RAISE EXCEPTION 'That group member was not found.';
    END IF;

    PERFORM public.block_study_account(me, p_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.unblock_study_buddy(p_user UUID)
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

    PERFORM public.lock_study_relationships();
    DELETE FROM public.study_blocks WHERE blocker = me AND blocked = p_user;
END;
$$;

-- Use the account's first name for blocks where the pair has never matched.
CREATE OR REPLACE FUNCTION public.my_study_blocks()
RETURNS TABLE (user_id UUID, name TEXT, course TEXT, blocked_at TIMESTAMPTZ, reported BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT block.blocked,
        coalesce(pair.name, public.study_buddy_first_name(account.raw_user_meta_data)),
        pair.course,
        block.created_at,
        EXISTS (
            SELECT 1 FROM public.study_buddy_reports report
            WHERE report.reported_by = block.blocker AND report.reported_user = block.blocked
        )
    FROM public.study_blocks block
    JOIN auth.users account ON account.id = block.blocked
    LEFT JOIN LATERAL (
        SELECT CASE WHEN match.user_a = block.blocked THEN match.user_a_name ELSE match.user_b_name END AS name,
               match.course
        FROM public.study_matches match
        WHERE (match.user_a = block.blocker AND match.user_b = block.blocked)
           OR (match.user_a = block.blocked AND match.user_b = block.blocker)
        ORDER BY match.created_at DESC, match.id DESC
        LIMIT 1
    ) pair ON true
    WHERE block.blocker = (SELECT auth.uid())
    ORDER BY block.created_at DESC;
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
               'at', recent.created_at
           ) ORDER BY recent.position), '[]'::jsonb)
    INTO chat
    FROM (
        SELECT sender, body, created_at, position FROM public.study_messages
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
               'at', context.created_at
           ) ORDER BY context.position)
    INTO chat
    FROM (
        (SELECT id, sender, body, created_at, position FROM public.study_messages message
         WHERE message.conversation_id = p_conversation_id AND message.position < target.position
           AND public.study_conversation_message_visible(p_conversation_id, message.position, me)
         ORDER BY message.position DESC LIMIT 2)
        UNION ALL
        SELECT target.id, target.sender, target.body, target.created_at, target.position
        UNION ALL
        (SELECT id, sender, body, created_at, position FROM public.study_messages message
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

REVOKE EXECUTE ON FUNCTION public.find_study_buddy_in_course(TEXT), public.block_study_account(UUID, UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.find_study_buddy(TEXT), public.block_study_group_member(BIGINT, UUID),
    public.report_study_group_message(BIGINT, BIGINT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_study_buddy(TEXT), public.block_study_group_member(BIGINT, UUID),
    public.report_study_group_message(BIGINT, BIGINT, TEXT, BOOLEAN) TO authenticated;

COMMIT;
