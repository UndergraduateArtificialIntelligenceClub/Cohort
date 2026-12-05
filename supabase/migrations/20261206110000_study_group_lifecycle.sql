BEGIN;

CREATE TABLE IF NOT EXISTS public.study_group_invites (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    conversation_id BIGINT NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
    inviter_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    invitee_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined', 'revoked', 'expired', 'ineligible')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp() + interval '7 days',
    decided_at TIMESTAMPTZ,
    CHECK (inviter_id <> invitee_id),
    CHECK ((status = 'pending') = (decided_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS study_group_invites_pending_idx
    ON public.study_group_invites (conversation_id, invitee_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS study_group_invites_conversation_idx
    ON public.study_group_invites (conversation_id);
CREATE INDEX IF NOT EXISTS study_group_invites_invitee_idx
    ON public.study_group_invites (invitee_id);
CREATE INDEX IF NOT EXISTS study_group_invites_inviter_idx
    ON public.study_group_invites (inviter_id);

CREATE TABLE IF NOT EXISTS public.study_group_create_requests (
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    request_id UUID NOT NULL,
    conversation_id BIGINT REFERENCES public.conversations (id) ON DELETE SET NULL,
    PRIMARY KEY (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS study_group_create_requests_conversation_idx
    ON public.study_group_create_requests (conversation_id) WHERE conversation_id IS NOT NULL;

ALTER TABLE public.study_group_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_group_create_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.study_group_invites, public.study_group_create_requests FROM PUBLIC, anon, authenticated;

-- Relationship changes acquire this lock before taking any conversation row locks.
-- Sending only takes the conversation lock because it does not change relationships.
CREATE OR REPLACE FUNCTION public.lock_study_relationships()
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    SELECT pg_advisory_xact_lock(137, 1);
$$;

-- Seats in a group, owner included. Everyone can have 5 buddies in a course, so 6 lets the owner invite all of
-- them. MAX_GROUP_MEMBERS in frontend/src/lib/studyBuddy.ts must match.
CREATE OR REPLACE FUNCTION public.study_group_seats()
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT 6;
$$;

CREATE OR REPLACE FUNCTION public.study_group_label(p_course TEXT, p_title TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT coalesce(p_title, p_course || ' study group');
$$;

CREATE OR REPLACE FUNCTION public.study_group_title(p_title TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    cleaned TEXT := nullif(regexp_replace(p_title, '^\s+|\s+$', '', 'g'), '');
BEGIN
    IF char_length(cleaned) > 80 THEN
        RAISE EXCEPTION 'Keep the group name under 81 characters.';
    END IF;
    RETURN cleaned;
END;
$$;

CREATE OR REPLACE FUNCTION public.study_group_invitee_eligible(
    p_owner_id UUID, p_course TEXT, p_conversation_id BIGINT, p_invitee_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.study_matches pair
        WHERE pair.course = p_course AND pair.ended_at IS NULL
          AND ((pair.user_a = p_owner_id AND pair.user_b = p_invitee_id)
            OR (pair.user_b = p_owner_id AND pair.user_a = p_invitee_id))
    )
    AND NOT EXISTS (
        SELECT 1
        FROM (
            SELECT p_owner_id AS user_id
            UNION ALL
            SELECT member.user_id
            FROM public.conversation_members member
            WHERE member.conversation_id = p_conversation_id AND member.left_at IS NULL
        ) peer
        JOIN public.study_blocks block ON
            (block.blocker = peer.user_id AND block.blocked = p_invitee_id)
            OR (block.blocked = peer.user_id AND block.blocker = p_invitee_id)
    );
$$;

-- Expired reservations are ineffective immediately. Persist terminal states
-- during group operations so retries get the same result.
CREATE OR REPLACE FUNCTION public.release_study_group_invites(
    p_conversation_id BIGINT, p_owner_id UUID, p_course TEXT, p_now TIMESTAMPTZ
)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    UPDATE public.study_group_invites invite
    SET status = CASE
            WHEN invite.expires_at <= p_now THEN 'expired'
            WHEN invite.inviter_id <> p_owner_id THEN 'revoked'
            ELSE 'ineligible'
        END,
        decided_at = p_now
    WHERE invite.conversation_id = p_conversation_id AND invite.status = 'pending'
      AND (
          invite.expires_at <= p_now OR invite.inviter_id <> p_owner_id
          OR NOT public.study_group_invitee_eligible(p_owner_id, p_course, p_conversation_id, invite.invitee_id)
      );
$$;

CREATE OR REPLACE FUNCTION public.eligible_study_group_buddies(p_course TEXT, p_conversation_id BIGINT DEFAULT NULL)
RETURNS TABLE (user_id UUID, first_name TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT buddy.id, public.study_buddy_first_name(buddy.raw_user_meta_data)
    FROM (
        SELECT DISTINCT CASE WHEN pair.user_a = auth.uid() THEN pair.user_b ELSE pair.user_a END AS id
        FROM public.study_matches pair
        WHERE auth.uid() IN (pair.user_a, pair.user_b) AND pair.ended_at IS NULL
          AND pair.course = public.normalize_course(p_course)
    ) existing
    JOIN auth.users buddy ON buddy.id = existing.id
    WHERE (
          p_conversation_id IS NULL
          OR EXISTS (
              SELECT 1 FROM public.conversations chat
              WHERE chat.id = p_conversation_id AND chat.kind = 'group'
                AND chat.owner_id = auth.uid() AND chat.course = public.normalize_course(p_course)
          )
      )
      AND public.study_group_invitee_eligible(
          auth.uid(), public.normalize_course(p_course), p_conversation_id, buddy.id
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.conversation_members member
          WHERE member.conversation_id = p_conversation_id AND member.user_id = buddy.id AND member.left_at IS NULL
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.study_group_invites invite
          WHERE invite.conversation_id = p_conversation_id AND invite.invitee_id = buddy.id
            AND invite.status = 'pending' AND invite.expires_at > statement_timestamp()
      )
    ORDER BY 2, buddy.id;
$$;

-- Someone's invitations they can still accept. The invite list, the Study Buddy badge and the invite push all
-- use this, so an invitation that expired or can no longer be accepted disappears from all three at once.
CREATE OR REPLACE FUNCTION public.open_study_group_invites_for(p_user UUID)
RETURNS TABLE (
    invite_id BIGINT, conversation_id BIGINT, course TEXT, label TEXT, inviter_name TEXT,
    expires_at TIMESTAMPTZ, created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT invite.id, chat.id, chat.course, public.study_group_label(chat.course, chat.title),
           public.study_buddy_first_name(inviter.raw_user_meta_data), invite.expires_at, invite.created_at
    FROM public.study_group_invites invite
    JOIN public.conversations chat ON chat.id = invite.conversation_id AND chat.owner_id = invite.inviter_id
    JOIN auth.users inviter ON inviter.id = invite.inviter_id
    WHERE invite.invitee_id = p_user AND invite.status = 'pending'
      AND invite.expires_at > statement_timestamp()
      AND public.study_group_invitee_eligible(chat.owner_id, chat.course, chat.id, invite.invitee_id);
$$;

CREATE OR REPLACE FUNCTION public.my_study_group_invites()
RETURNS TABLE (
    invite_id BIGINT, conversation_id BIGINT, course TEXT, label TEXT, inviter_name TEXT, expires_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT invite.invite_id, invite.conversation_id, invite.course, invite.label, invite.inviter_name, invite.expires_at
    FROM public.open_study_group_invites_for(auth.uid()) invite
    ORDER BY invite.created_at DESC, invite.invite_id DESC;
$$;

CREATE OR REPLACE FUNCTION public.create_study_group(
    p_course TEXT, p_title TEXT, p_invitee_ids UUID[], p_request_id UUID
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    course_code TEXT := public.normalize_course(p_course);
    chat_id BIGINT;
    created TIMESTAMPTZ;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF p_request_id IS NULL THEN
        RAISE EXCEPTION 'A group creation request ID is required.';
    END IF;

    PERFORM public.lock_study_relationships();

    SELECT request.conversation_id INTO chat_id
    FROM public.study_group_create_requests request
    WHERE request.user_id = me AND request.request_id = p_request_id;
    IF FOUND THEN
        IF chat_id IS NULL THEN
            RAISE EXCEPTION 'That group was closed.';
        END IF;
        RETURN chat_id;
    END IF;

    IF coalesce(char_length(course_code), 0) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Pick a course first.';
    END IF;
    IF coalesce(cardinality(p_invitee_ids), 0) NOT BETWEEN 2 AND public.study_group_seats() - 1 OR (
        SELECT count(DISTINCT invitee) FROM unnest(p_invitee_ids) AS invitees(invitee)
    ) <> cardinality(p_invitee_ids) THEN
        RAISE EXCEPTION 'Choose two to five distinct study buddies.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM unnest(p_invitee_ids) AS invitees(invitee)
        WHERE NOT public.study_group_invitee_eligible(me, course_code, NULL, invitee)
    ) THEN
        RAISE EXCEPTION 'Every invitee must be one of your eligible study buddies in this course.';
    END IF;

    created := clock_timestamp();
    INSERT INTO public.conversations (kind, course, owner_id, title, created_at)
    VALUES ('group', course_code, me, public.study_group_title(p_title), created)
    RETURNING id INTO chat_id;

    INSERT INTO public.conversation_members
        (conversation_id, user_id, joined_at, joined_after_position, read_at, read_message_position)
    VALUES (chat_id, me, created, 0, created, 0);

    INSERT INTO public.study_group_invites (conversation_id, inviter_id, invitee_id, created_at, expires_at)
    SELECT chat_id, me, invitee, created, created + interval '7 days'
    FROM unnest(p_invitee_ids) AS invitees(invitee);

    INSERT INTO public.study_group_create_requests (user_id, request_id, conversation_id)
    VALUES (me, p_request_id, chat_id);

    RETURN chat_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.invite_study_group_member(p_conversation_id BIGINT, p_invitee_id UUID)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    chat public.conversations;
    invite_id BIGINT;
    changed TIMESTAMPTZ;
BEGIN
    PERFORM public.lock_study_relationships();
    SELECT * INTO chat FROM public.conversations
    WHERE id = p_conversation_id AND kind = 'group' AND owner_id = auth.uid()
    FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only the group owner can invite study buddies.';
    END IF;

    changed := clock_timestamp();
    PERFORM public.release_study_group_invites(chat.id, chat.owner_id, chat.course, changed);
    SELECT id INTO invite_id FROM public.study_group_invites
    WHERE conversation_id = chat.id AND invitee_id = p_invitee_id AND status = 'pending';
    IF FOUND THEN
        RETURN invite_id;
    END IF;

    IF NOT public.study_group_invitee_eligible(chat.owner_id, chat.course, chat.id, p_invitee_id) OR EXISTS (
        SELECT 1 FROM public.conversation_members
        WHERE conversation_id = chat.id AND user_id = p_invitee_id AND left_at IS NULL
    ) THEN
        RAISE EXCEPTION 'That study buddy cannot be invited to this group.';
    END IF;

    IF (
        (SELECT count(*) FROM public.conversation_members WHERE conversation_id = chat.id AND left_at IS NULL)
        + (SELECT count(*) FROM public.study_group_invites WHERE conversation_id = chat.id AND status = 'pending')
    ) >= public.study_group_seats() THEN
        RAISE EXCEPTION 'This study group is full.';
    END IF;

    INSERT INTO public.study_group_invites (conversation_id, inviter_id, invitee_id, created_at, expires_at)
    VALUES (chat.id, chat.owner_id, p_invitee_id, changed, changed + interval '7 days')
    RETURNING id INTO invite_id;
    RETURN invite_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_study_group_invite(p_invite_id BIGINT, p_accept BOOLEAN)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    chat public.conversations;
    invite public.study_group_invites;
    changed TIMESTAMPTZ;
BEGIN
    IF p_accept IS NULL THEN
        RAISE EXCEPTION 'Choose whether to accept this invitation.';
    END IF;

    PERFORM public.lock_study_relationships();
    SELECT * INTO invite FROM public.study_group_invites WHERE id = p_invite_id AND invitee_id = me;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That invitation was not found.';
    END IF;
    SELECT * INTO STRICT chat FROM public.conversations WHERE id = invite.conversation_id FOR NO KEY UPDATE;

    changed := clock_timestamp();
    PERFORM public.release_study_group_invites(chat.id, chat.owner_id, chat.course, changed);
    SELECT * INTO STRICT invite FROM public.study_group_invites WHERE id = p_invite_id;
    IF invite.status <> 'pending' THEN
        RETURN invite.status;
    END IF;

    UPDATE public.study_group_invites
    SET status = CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END, decided_at = changed
    WHERE id = invite.id RETURNING status INTO invite.status;

    IF p_accept THEN
        INSERT INTO public.conversation_members
            (conversation_id, user_id, joined_at, joined_after_position, read_at, read_message_position)
        VALUES (chat.id, me, changed, chat.last_message_position, changed, chat.last_message_position);
        IF chat.opened_at IS NULL THEN
            UPDATE public.conversations SET opened_at = changed WHERE id = chat.id;
        END IF;
        PERFORM public.release_study_group_invites(chat.id, chat.owner_id, chat.course, changed);
    END IF;
    RETURN invite.status;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_study_group_invite(p_invite_id BIGINT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    chat public.conversations;
    invite_status TEXT;
    changed TIMESTAMPTZ;
BEGIN
    PERFORM public.lock_study_relationships();
    SELECT chat_row.* INTO chat
    FROM public.conversations chat_row
    JOIN public.study_group_invites invite ON invite.conversation_id = chat_row.id
    WHERE invite.id = p_invite_id AND chat_row.owner_id = auth.uid()
    FOR NO KEY UPDATE OF chat_row;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only the group owner can revoke invitations.';
    END IF;

    changed := clock_timestamp();
    PERFORM public.release_study_group_invites(chat.id, chat.owner_id, chat.course, changed);
    UPDATE public.study_group_invites SET status = 'revoked', decided_at = changed
    WHERE id = p_invite_id AND status = 'pending';
    SELECT status INTO STRICT invite_status FROM public.study_group_invites WHERE id = p_invite_id;
    RETURN invite_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.rename_study_group(p_conversation_id BIGINT, p_title TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    label TEXT;
BEGIN
    PERFORM public.lock_study_relationships();
    UPDATE public.conversations SET title = public.study_group_title(p_title)
    WHERE id = p_conversation_id AND kind = 'group' AND owner_id = auth.uid()
    RETURNING public.study_group_label(course, title) INTO label;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only the group owner can rename the group.';
    END IF;
    RETURN label;
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_study_group_member(p_conversation_id BIGINT, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    chat public.conversations;
    successor UUID;
    changed TIMESTAMPTZ;
BEGIN
    PERFORM public.lock_study_relationships();
    SELECT * INTO chat FROM public.conversations WHERE id = p_conversation_id AND kind = 'group' FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    changed := clock_timestamp();
    UPDATE public.conversation_members SET left_at = changed
    WHERE conversation_id = chat.id AND user_id = p_user_id AND left_at IS NULL;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF chat.owner_id = p_user_id THEN
        PERFORM public.release_study_group_invites(chat.id, chat.owner_id, chat.course, changed);
        UPDATE public.study_group_invites SET status = 'revoked', decided_at = changed
        WHERE conversation_id = chat.id AND inviter_id = p_user_id AND status = 'pending';

        SELECT user_id INTO successor FROM public.conversation_members
        WHERE conversation_id = chat.id AND left_at IS NULL
        ORDER BY joined_at, id LIMIT 1;
        IF FOUND THEN
            UPDATE public.conversations SET owner_id = successor WHERE id = chat.id;
        ELSE
            DELETE FROM public.conversations WHERE id = chat.id;
        END IF;
    END IF;
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_study_group(p_conversation_id BIGINT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.leave_study_group_member(p_conversation_id, auth.uid());
$$;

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
        'invites', CASE WHEN chat.owner_id = auth.uid() THEN invites.details ELSE '[]'::jsonb END,
        'available_seats', public.study_group_seats() - members.total - invites.reserved
    )
    FROM public.conversations chat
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
    WHERE chat.id = p_conversation_id AND chat.kind = 'group'
      AND EXISTS (
          SELECT 1 FROM public.conversation_members member
          WHERE member.conversation_id = chat.id AND member.user_id = auth.uid() AND member.left_at IS NULL
      );
$$;

-- Get the relationship lock before PostgreSQL locks the account rows being deleted.
CREATE OR REPLACE FUNCTION public.lock_study_relationships_on_account_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.lock_study_relationships();
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_study_groups_on_account_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    chat_id BIGINT;
BEGIN
    FOR chat_id IN
        SELECT chat.id
        FROM public.conversations chat
        JOIN public.conversation_members member ON member.conversation_id = chat.id
        WHERE chat.kind = 'group' AND member.user_id = OLD.id AND member.left_at IS NULL
        ORDER BY chat.id
    LOOP
        PERFORM public.leave_study_group_member(chat_id, OLD.id);
    END LOOP;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS study_group_lock_on_account_delete ON auth.users;
CREATE TRIGGER study_group_lock_on_account_delete
BEFORE DELETE ON auth.users
FOR EACH STATEMENT EXECUTE FUNCTION public.lock_study_relationships_on_account_delete();

DROP TRIGGER IF EXISTS study_group_leave_on_account_delete ON auth.users;
CREATE TRIGGER study_group_leave_on_account_delete
BEFORE DELETE ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.leave_study_groups_on_account_delete();

REVOKE EXECUTE ON FUNCTION public.lock_study_relationships(), public.study_group_seats(),
    public.open_study_group_invites_for(UUID), public.study_group_label(TEXT, TEXT),
    public.study_group_title(TEXT), public.study_group_invitee_eligible(UUID, TEXT, BIGINT, UUID),
    public.release_study_group_invites(BIGINT, UUID, TEXT, TIMESTAMPTZ),
    public.leave_study_group_member(BIGINT, UUID), public.lock_study_relationships_on_account_delete(),
    public.leave_study_groups_on_account_delete()
    FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.eligible_study_group_buddies(TEXT, BIGINT),
    public.my_study_group_invites(), public.create_study_group(TEXT, TEXT, UUID[], UUID),
    public.invite_study_group_member(BIGINT, UUID), public.respond_to_study_group_invite(BIGINT, BOOLEAN),
    public.revoke_study_group_invite(BIGINT), public.rename_study_group(BIGINT, TEXT),
    public.leave_study_group(BIGINT), public.study_group_details(BIGINT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.eligible_study_group_buddies(TEXT, BIGINT),
    public.my_study_group_invites(), public.create_study_group(TEXT, TEXT, UUID[], UUID),
    public.invite_study_group_member(BIGINT, UUID), public.respond_to_study_group_invite(BIGINT, BOOLEAN),
    public.revoke_study_group_invite(BIGINT), public.rename_study_group(BIGINT, TEXT),
    public.leave_study_group(BIGINT), public.study_group_details(BIGINT) TO authenticated;

COMMIT;
