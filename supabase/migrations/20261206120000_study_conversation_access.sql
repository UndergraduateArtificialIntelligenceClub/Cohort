BEGIN;

ALTER TABLE public.conversation_members
    ADD COLUMN IF NOT EXISTS unread_generation BIGINT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.study_conversation_message_visible(
    p_conversation_id BIGINT, p_position BIGINT, p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.conversation_members member
        WHERE member.conversation_id = p_conversation_id AND member.user_id = p_user_id
          AND member.left_at IS NULL AND p_position > member.joined_after_position
    );
$$;

-- Policy wrappers derive the caller from the session. They cannot inspect
-- another person's membership or history boundary.
CREATE OR REPLACE FUNCTION public.can_read_study_message(p_conversation_id BIGINT, p_position BIGINT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.study_conversation_message_visible(p_conversation_id, p_position, auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.can_read_study_conversation(p_conversation_id BIGINT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.conversation_members member
        WHERE member.conversation_id = p_conversation_id AND member.user_id = auth.uid() AND member.left_at IS NULL
    );
$$;

CREATE OR REPLACE FUNCTION public.can_send_study_message(p_conversation_id BIGINT)
RETURNS BOOLEAN
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.conversations chat
        LEFT JOIN public.study_matches pair ON pair.id = chat.match_id
        WHERE chat.id = p_conversation_id
          AND public.can_read_study_conversation(chat.id)
          AND CASE
              WHEN chat.kind = 'pair' THEN pair.id IS NOT NULL AND pair.ended_at IS NULL
              ELSE chat.opened_at IS NOT NULL AND (
                  SELECT count(*) FROM public.conversation_members member
                  WHERE member.conversation_id = chat.id AND member.left_at IS NULL
              ) >= 2
          END
    );
$$;

DROP POLICY IF EXISTS "Users can read their own chats" ON public.study_messages;
CREATE POLICY "Users can read their own chats" ON public.study_messages
FOR SELECT TO authenticated
USING (public.can_read_study_message(conversation_id, position));

-- The insert trigger takes the conversation lock before this policy checks
-- writable membership. The volatile check gets a fresh snapshot after any wait.
DROP POLICY IF EXISTS "Users can send in their own active chats" ON public.study_messages;
CREATE POLICY "Users can send in their own active chats" ON public.study_messages
FOR INSERT TO authenticated
WITH CHECK (sender = (SELECT auth.uid()) AND public.can_send_study_message(conversation_id));

DROP POLICY IF EXISTS "Members can read their own conversations" ON public.conversations;
CREATE POLICY "Members can read their own conversations" ON public.conversations
FOR SELECT TO authenticated
USING (public.can_read_study_conversation(id));

GRANT SELECT (id, kind, match_id, course, owner_id, title, opened_at, created_at)
    ON public.conversations TO authenticated;

CREATE OR REPLACE FUNCTION public.study_conversation_first_unread(
    p_user_id UUID, p_conversation_id BIGINT, p_kind TEXT, p_joined_after_position BIGINT,
    p_read_at TIMESTAMPTZ, p_read_message_position BIGINT, p_created_at TIMESTAMPTZ
)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_kind = 'pair' AND p_read_at IS NULL THEN p_created_at
        ELSE (
            SELECT msg.created_at FROM public.study_messages msg
            WHERE msg.conversation_id = p_conversation_id AND msg.sender <> p_user_id
              AND msg.position > greatest(p_joined_after_position, coalesce(p_read_message_position, 0))
              AND (p_read_message_position IS NOT NULL OR msg.created_at > p_read_at)
            ORDER BY msg.position LIMIT 1
        )
    END;
$$;

CREATE OR REPLACE FUNCTION public.study_conversation_unread_activity(p_user UUID)
RETURNS TABLE (
    conversation_id BIGINT, match_id BIGINT, kind TEXT, course TEXT, unread_since TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT chat.id, chat.match_id, chat.kind, chat.course, activity.unread_since
    FROM public.conversation_members member
    JOIN public.conversations chat ON chat.id = member.conversation_id
    LEFT JOIN public.study_matches pair ON pair.id = chat.match_id
    CROSS JOIN LATERAL public.study_conversation_first_unread(
        p_user, chat.id, chat.kind, member.joined_after_position,
        member.read_at, member.read_message_position, chat.created_at
    ) activity (unread_since)
    WHERE member.user_id = p_user AND member.left_at IS NULL
      AND (chat.kind = 'group' OR pair.ended_at IS NULL)
      AND activity.unread_since IS NOT NULL;
$$;

-- The Study Buddy badge: chats with something unread, plus group invitations waiting for an answer.
CREATE OR REPLACE FUNCTION public.study_buddy_unread_for(p_user UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT (SELECT count(*)::int FROM public.study_conversation_unread_activity(p_user))
         + (SELECT count(*)::int FROM public.open_study_group_invites_for(p_user));
$$;

CREATE OR REPLACE FUNCTION public.study_buddy_unread_count()
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.study_buddy_unread_for(auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.mark_study_conversation_read(
    p_conversation_id BIGINT, p_message_id BIGINT DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    mine public.conversation_members;
    acknowledged_at TIMESTAMPTZ;
    acknowledged_position BIGINT;
BEGIN
    PERFORM 1 FROM auth.users WHERE id = me FOR KEY SHARE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    PERFORM 1 FROM public.conversations chat
    WHERE chat.id = p_conversation_id AND public.can_read_study_conversation(chat.id)
    FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT * INTO mine FROM public.conversation_members
    WHERE conversation_id = p_conversation_id AND user_id = me AND left_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF p_message_id IS NULL THEN
        -- Opening an empty pair clears the new-match indicator without
        -- acknowledging any message the caller has not received.
        IF mine.read_at IS NOT NULL THEN
            RETURN;
        END IF;
        SELECT created_at INTO acknowledged_at FROM public.conversations WHERE id = p_conversation_id;
        acknowledged_position := mine.joined_after_position;
    ELSE
        SELECT msg.created_at, msg.position INTO acknowledged_at, acknowledged_position
        FROM public.study_messages msg
        WHERE msg.id = p_message_id AND msg.conversation_id = p_conversation_id
          AND msg.position > mine.joined_after_position;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That message was not found.';
        END IF;
        IF (mine.read_message_position IS NOT NULL AND acknowledged_position <= mine.read_message_position)
          OR (mine.read_message_position IS NULL AND acknowledged_at <= mine.read_at) THEN
            RETURN;
        END IF;
    END IF;

    UPDATE public.conversation_members
    SET read_at = greatest(read_at, acknowledged_at),
        read_message_position = acknowledged_position,
        -- A partial acknowledgement leaves the existing unread period open.
        unread_generation = unread_generation + CASE WHEN EXISTS (
            SELECT 1 FROM public.study_messages msg
            WHERE msg.conversation_id = p_conversation_id AND msg.sender <> me
              AND msg.position > acknowledged_position
        ) THEN 0 ELSE 1 END
    WHERE id = mine.id;
END;
$$;

DROP TRIGGER IF EXISTS study_matches_copy_reads ON public.study_matches;

-- Old clients do not send a cursor. Preserve their open-chat behavior by
-- acknowledging the latest message visible when this legacy call is made.
CREATE OR REPLACE FUNCTION public.mark_study_match_read(p_match_id BIGINT)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.mark_study_conversation_read(chat.id, last_msg.id)
    FROM public.conversations chat
    LEFT JOIN LATERAL (
        SELECT msg.id FROM public.study_messages msg
        WHERE msg.conversation_id = chat.id ORDER BY msg.position DESC LIMIT 1
    ) last_msg ON true
    WHERE chat.match_id = p_match_id AND public.can_read_study_conversation(chat.id);
$$;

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
           left(last_msg.body, 140), last_msg.sender = auth.uid(), last_msg.created_at,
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
        SELECT msg.id, msg.body, msg.sender, msg.created_at, msg.position
        FROM public.study_messages msg
        WHERE msg.conversation_id = chat.id AND msg.position > mine.joined_after_position
        ORDER BY msg.position DESC LIMIT 1
    ) last_msg ON true
    WHERE mine.user_id = auth.uid() AND mine.left_at IS NULL
      AND (chat.kind = 'group' OR pair.ended_at IS NULL)
    ORDER BY coalesce(last_msg.created_at, chat.created_at) DESC, chat.id DESC;
$$;

CREATE OR REPLACE FUNCTION public.my_study_chats()
RETURNS TABLE (
    id BIGINT, course TEXT, user_a UUID, user_b UUID, user_a_name TEXT, user_b_name TEXT,
    ended_at TIMESTAMPTZ, created_at TIMESTAMPTZ, last_body TEXT, last_from_me BOOLEAN,
    last_at TIMESTAMPTZ, unread BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pair.id, pair.course, pair.user_a, pair.user_b, pair.user_a_name, pair.user_b_name,
           pair.ended_at, pair.created_at, chat.last_body, chat.last_from_me, chat.last_at, chat.unread
    FROM public.my_study_conversations() chat
    JOIN public.study_matches pair ON pair.id = chat.match_id
    ORDER BY coalesce(chat.last_at, chat.created_at) DESC, chat.conversation_id DESC;
$$;

-- A caller can receive this row after leaving because its policy depends
-- only on the receiving user. Revision changes carry no chat data.
CREATE TABLE IF NOT EXISTS public.study_conversation_refresh (
    user_id UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    revision BIGINT NOT NULL DEFAULT 1
);
ALTER TABLE public.study_conversation_refresh ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.study_conversation_refresh FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.study_conversation_refresh TO authenticated;

DROP POLICY IF EXISTS "Users can receive their own study conversation refresh" ON public.study_conversation_refresh;
CREATE POLICY "Users can receive their own study conversation refresh" ON public.study_conversation_refresh
FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.refresh_study_conversations(p_users UUID[])
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    INSERT INTO public.study_conversation_refresh (user_id)
    SELECT id FROM auth.users WHERE id = ANY (p_users) ORDER BY id
    ON CONFLICT (user_id) DO UPDATE SET revision = public.study_conversation_refresh.revision + 1;
$$;

CREATE OR REPLACE FUNCTION public.refresh_on_study_conversation_member_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    affected UUID := coalesce(NEW.user_id, OLD.user_id);
    chat_id BIGINT := coalesce(NEW.conversation_id, OLD.conversation_id);
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.left_at IS NOT DISTINCT FROM OLD.left_at THEN
        PERFORM public.refresh_study_conversations(ARRAY[affected]);
    ELSE
        PERFORM public.refresh_study_conversations(ARRAY(
            SELECT user_id FROM public.conversation_members WHERE conversation_id = chat_id AND left_at IS NULL
            UNION SELECT affected
        ));
    END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_on_study_group_invite_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.refresh_study_conversations(ARRAY[
        coalesce(NEW.invitee_id, OLD.invitee_id), coalesce(NEW.inviter_id, OLD.inviter_id)
    ]);
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_on_study_group_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.refresh_study_conversations(ARRAY(
        SELECT user_id FROM public.conversation_members WHERE conversation_id = NEW.id AND left_at IS NULL
        UNION
        SELECT invitee_id FROM public.study_group_invites WHERE conversation_id = NEW.id AND status = 'pending'
    ));
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS study_conversation_member_refresh ON public.conversation_members;
CREATE TRIGGER study_conversation_member_refresh
AFTER INSERT OR UPDATE OR DELETE ON public.conversation_members
FOR EACH ROW EXECUTE FUNCTION public.refresh_on_study_conversation_member_change();

DROP TRIGGER IF EXISTS study_group_invite_refresh ON public.study_group_invites;
CREATE TRIGGER study_group_invite_refresh
AFTER INSERT OR UPDATE OR DELETE ON public.study_group_invites
FOR EACH ROW EXECUTE FUNCTION public.refresh_on_study_group_invite_change();

DROP TRIGGER IF EXISTS study_group_refresh ON public.conversations;
CREATE TRIGGER study_group_refresh
AFTER UPDATE OF owner_id, title, opened_at ON public.conversations
FOR EACH ROW
WHEN ((OLD.owner_id, OLD.title, OLD.opened_at) IS DISTINCT FROM (NEW.owner_id, NEW.title, NEW.opened_at))
EXECUTE FUNCTION public.refresh_on_study_group_change();

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'study_conversation_refresh'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.study_conversation_refresh;
    END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.study_conversation_message_visible(BIGINT, BIGINT, UUID),
    public.study_conversation_first_unread(UUID, BIGINT, TEXT, BIGINT, TIMESTAMPTZ, BIGINT, TIMESTAMPTZ),
    public.study_conversation_unread_activity(UUID), public.study_buddy_unread_for(UUID),
    public.refresh_study_conversations(UUID[]), public.refresh_on_study_conversation_member_change(),
    public.refresh_on_study_group_invite_change(), public.refresh_on_study_group_change()
    FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.can_read_study_message(BIGINT, BIGINT),
    public.can_read_study_conversation(BIGINT), public.can_send_study_message(BIGINT),
    public.mark_study_conversation_read(BIGINT, BIGINT), public.my_study_conversations() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.can_read_study_message(BIGINT, BIGINT),
    public.can_read_study_conversation(BIGINT), public.can_send_study_message(BIGINT),
    public.mark_study_conversation_read(BIGINT, BIGINT), public.my_study_conversations() TO authenticated;

COMMIT;
