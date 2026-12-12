-- A group chat's owner can remove a member. Run after 20261206110000_study_group_lifecycle.sql. Safe to run twice.
--
-- Until now the only way to deal with someone disruptive in your group was to block or report them, or to leave
-- the group yourself. Removing someone is the same step as them leaving (leave_study_group_member()): their
-- membership gets a left_at, so study_messages' read policy stops showing them the group at once, and
-- refresh_study_conversations() pings everyone's inbox (live_pings). Nothing about who can read what changes
-- here. The owner can invite them back later; like anyone who rejoins, they'd only see messages from then on.

BEGIN;

CREATE OR REPLACE FUNCTION public.remove_study_group_member(p_conversation_id BIGINT, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    -- The same lock order as leaving and inviting, so a removal can't race an owner handover or an invite
    PERFORM public.lock_study_relationships();
    PERFORM 1 FROM public.conversations
    WHERE id = p_conversation_id AND kind = 'group' AND owner_id = auth.uid()
    FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only the group owner can remove members.';
    END IF;
    -- Leaving would hand the group to someone else, which is Leave group's job, with its own warning
    IF p_user_id = auth.uid() THEN
        RAISE EXCEPTION 'Use Leave group to leave it yourself.';
    END IF;
    -- False when they'd already left or been removed, so pressing Remove twice isn't an error
    RETURN public.leave_study_group_member(p_conversation_id, p_user_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.remove_study_group_member(BIGINT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_study_group_member(BIGINT, UUID) TO authenticated;

COMMIT;
