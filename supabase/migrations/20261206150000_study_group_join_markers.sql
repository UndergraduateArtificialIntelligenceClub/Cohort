-- Show accepted joins in the thread from the viewer's current membership onward.
-- Acceptance records joined_at and decided_at together under the conversation lock.

BEGIN;

CREATE OR REPLACE FUNCTION public.study_group_details(p_conversation_id BIGINT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'conversation_id', chat.id,
        'course', chat.course,
        'label', public.study_group_label(chat.course, chat.title),
        'title', chat.title,
        'owner_id', chat.owner_id,
        'opened_at', chat.opened_at,
        'can_manage', chat.owner_id = auth.uid(),
        'can_send', chat.opened_at IS NOT NULL AND members.total >= 2,
        'members', members.details,
        'join_markers', joins.details,
        'invites', CASE WHEN chat.owner_id = auth.uid() THEN invites.details ELSE '[]'::jsonb END,
        'available_seats', public.study_group_seats() - members.total - invites.reserved
    )
    FROM public.conversations chat
    JOIN public.conversation_members viewer
      ON viewer.conversation_id = chat.id AND viewer.user_id = auth.uid() AND viewer.left_at IS NULL
    CROSS JOIN LATERAL (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'membership_id', member.id,
            'first_name', public.study_buddy_first_name(account.raw_user_meta_data),
            'is_me', member.id = viewer.id,
            'after_position', member.joined_after_position
        ) ORDER BY member.joined_after_position, member.id), '[]'::JSONB) AS details
        FROM public.conversation_members member
        JOIN auth.users account ON account.id = member.user_id
        WHERE member.conversation_id = chat.id
          AND (member.joined_after_position, member.id) >= (viewer.joined_after_position, viewer.id)
          AND EXISTS (
              SELECT 1 FROM public.study_group_invites invite
              WHERE invite.conversation_id = member.conversation_id AND invite.invitee_id = member.user_id
                AND invite.status = 'accepted' AND invite.decided_at = member.joined_at
          )
    ) joins
    CROSS JOIN LATERAL (
        SELECT count(*) AS total, jsonb_agg(jsonb_build_object(
            'user_id', member.user_id,
            'first_name', public.study_buddy_first_name(account.raw_user_meta_data),
            'joined_at', member.joined_at
        ) ORDER BY member.joined_at, member.id) AS details
        FROM public.conversation_members member
        JOIN auth.users account ON account.id = member.user_id
        WHERE member.conversation_id = chat.id AND member.left_at IS NULL
    ) members
    CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE current_invites.status = 'pending') AS reserved,
               coalesce(jsonb_agg(jsonb_build_object(
                   'invite_id', current_invites.id,
                   'invitee_id', current_invites.invitee_id,
                   'first_name', current_invites.first_name,
                   'status', current_invites.status,
                   'expires_at', current_invites.expires_at
               ) ORDER BY current_invites.id DESC), '[]'::jsonb) AS details
        FROM (
            SELECT invite.id, invite.invitee_id, invite.expires_at,
                   public.study_buddy_first_name(account.raw_user_meta_data) AS first_name,
                   CASE
                       WHEN invite.status <> 'pending' THEN invite.status
                       WHEN invite.expires_at <= statement_timestamp() THEN 'expired'
                       WHEN NOT public.study_group_invitee_eligible(chat.owner_id, chat.course, chat.id, invite.invitee_id)
                           THEN 'ineligible'
                       ELSE 'pending'
                   END AS status
            FROM public.study_group_invites invite
            JOIN auth.users account ON account.id = invite.invitee_id
            WHERE invite.conversation_id = chat.id AND invite.inviter_id = chat.owner_id
        ) current_invites
    ) invites
    WHERE chat.id = p_conversation_id AND chat.kind = 'group';
$$;

REVOKE EXECUTE ON FUNCTION public.study_group_details(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.study_group_details(BIGINT) TO authenticated;

COMMIT;
