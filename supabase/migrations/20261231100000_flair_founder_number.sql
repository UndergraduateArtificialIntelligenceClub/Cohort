-- The First 100 badge shows the number someone joined as (#1, #37), not a generic mark. Run after
-- 20261230160000_invite_contest.sql. Safe to run twice.
--
-- conversation_flair() (same as in 20261216130000_coins_quests_badges.sql) now also returns founder_number: the
-- person's member number, only while First 100 is one of their pinned badges. So it reaches exactly the people who
-- already see that badge (people sharing an active chat with them), and only when they chose to show it. Unpinning
-- the badge hides the number again. Nobody else's member number is ever returned.
--
-- Adding a column to what a function returns means dropping it first; both happen in one transaction, so there's no
-- moment without it.

BEGIN;

DROP FUNCTION IF EXISTS public.conversation_flair(BIGINT);

CREATE FUNCTION public.conversation_flair(p_conversation BIGINT)
RETURNS TABLE (user_id UUID, frame TEXT, name_color TEXT, title TEXT, font TEXT, badges TEXT[], founder_number INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT member.user_id, e.frame, e.name_color, e.title, e.font, e.pinned_badges,
           CASE WHEN 'first-100' = ANY (e.pinned_badges) THEN n.number END
    FROM public.conversation_members member
    JOIN public.equipped_items e ON e.user_id = member.user_id
    LEFT JOIN public.member_numbers n ON n.user_id = member.user_id
    WHERE member.conversation_id = p_conversation
      AND member.left_at IS NULL
      AND EXISTS (SELECT 1 FROM public.my_study_conversations() c WHERE c.conversation_id = p_conversation);
$$;

REVOKE EXECUTE ON FUNCTION public.conversation_flair(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conversation_flair(BIGINT) TO authenticated;

COMMIT;
