BEGIN;

-- Freeze the two old write paths while the new key is installed and populated.
LOCK TABLE public.study_matches, public.study_messages IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS public.conversations (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('pair', 'group')),
    match_id BIGINT UNIQUE REFERENCES public.study_matches (id) ON DELETE CASCADE,
    course TEXT NOT NULL,
    owner_id UUID REFERENCES auth.users (id),
    title TEXT CHECK (char_length(title) BETWEEN 1 AND 80 AND title = btrim(title)),
    opened_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    last_message_position BIGINT NOT NULL DEFAULT 0 CHECK (last_message_position >= 0),
    CHECK (
        (kind = 'pair' AND match_id IS NOT NULL AND owner_id IS NULL AND title IS NULL AND opened_at IS NOT NULL)
        OR (kind = 'group' AND match_id IS NULL AND owner_id IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS public.conversation_members (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    conversation_id BIGINT NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ NOT NULL,
    joined_after_position BIGINT NOT NULL CHECK (joined_after_position >= 0),
    left_at TIMESTAMPTZ,
    read_at TIMESTAMPTZ,
    read_message_position BIGINT CHECK (read_message_position >= joined_after_position)
);

CREATE UNIQUE INDEX IF NOT EXISTS conversation_members_active_idx
    ON public.conversation_members (conversation_id, user_id) WHERE left_at IS NULL;
CREATE INDEX IF NOT EXISTS conversation_members_user_idx
    ON public.conversation_members (user_id, conversation_id);
CREATE INDEX IF NOT EXISTS conversation_members_conversation_idx
    ON public.conversation_members (conversation_id);
CREATE INDEX IF NOT EXISTS conversations_owner_idx
    ON public.conversations (owner_id) WHERE owner_id IS NOT NULL;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversations, public.conversation_members FROM PUBLIC, anon, authenticated;

ALTER TABLE public.study_messages
    ADD COLUMN IF NOT EXISTS conversation_id BIGINT REFERENCES public.conversations (id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS position BIGINT,
    ALTER COLUMN match_id DROP NOT NULL;

INSERT INTO public.conversations (kind, match_id, course, created_at, opened_at)
SELECT 'pair', id, course, created_at, created_at
FROM public.study_matches
ON CONFLICT (match_id) DO NOTHING;

INSERT INTO public.conversation_members (conversation_id, user_id, joined_at, joined_after_position, read_at)
SELECT chat.id, person.user_id, chat.created_at, 0, person.read_at
FROM public.conversations chat
JOIN public.study_matches pair ON pair.id = chat.match_id
CROSS JOIN LATERAL (VALUES (pair.user_a, pair.user_a_read_at), (pair.user_b, pair.user_b_read_at))
    person (user_id, read_at)
ON CONFLICT (conversation_id, user_id) WHERE left_at IS NULL DO NOTHING;

WITH historical AS (
    SELECT msg.id, chat.id AS conversation_id,
           row_number() OVER (PARTITION BY chat.id ORDER BY msg.created_at, msg.id) AS position
    FROM public.study_messages msg
    JOIN public.conversations chat ON chat.match_id = msg.match_id
    WHERE msg.conversation_id IS NULL
)
UPDATE public.study_messages msg
SET conversation_id = historical.conversation_id, position = historical.position
FROM historical
WHERE msg.id = historical.id;

UPDATE public.conversations chat
SET last_message_position = tail.position
FROM (
    SELECT conversation_id, max(position) AS position
    FROM public.study_messages
    GROUP BY conversation_id
) tail
WHERE chat.id = tail.conversation_id AND chat.last_message_position < tail.position;

ALTER TABLE public.study_messages
    ALTER COLUMN conversation_id SET NOT NULL,
    ALTER COLUMN position SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS study_messages_conversation_position_idx
    ON public.study_messages (conversation_id, position);

CREATE OR REPLACE FUNCTION public.create_study_pair_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    chat_id BIGINT;
BEGIN
    INSERT INTO public.conversations (kind, match_id, course, created_at, opened_at)
    VALUES ('pair', NEW.id, NEW.course, NEW.created_at, NEW.created_at)
    RETURNING id INTO chat_id;

    INSERT INTO public.conversation_members (conversation_id, user_id, joined_at, joined_after_position, read_at)
    VALUES (chat_id, NEW.user_a, NEW.created_at, 0, NEW.user_a_read_at),
           (chat_id, NEW.user_b, NEW.created_at, 0, NEW.user_b_read_at);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_matches_create_conversation ON public.study_matches;
CREATE TRIGGER study_matches_create_conversation
AFTER INSERT ON public.study_matches
FOR EACH ROW EXECUTE FUNCTION public.create_study_pair_conversation();

-- Keep legacy reads made between the two migrations. Once the unified read RPC
-- is installed, both clients update membership directly.
CREATE OR REPLACE FUNCTION public.copy_legacy_study_pair_reads()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.conversation_members member
    SET read_at = person.read_at
    FROM public.conversations chat
    CROSS JOIN LATERAL (VALUES (NEW.user_a, NEW.user_a_read_at), (NEW.user_b, NEW.user_b_read_at))
        person (user_id, read_at)
    WHERE chat.match_id = NEW.id AND member.conversation_id = chat.id AND member.user_id = person.user_id
      AND person.read_at > coalesce(member.read_at, '-infinity'::timestamptz);
    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF to_regprocedure('public.mark_study_conversation_read(bigint,bigint)') IS NULL THEN
        DROP TRIGGER IF EXISTS study_matches_copy_reads ON public.study_matches;
        CREATE TRIGGER study_matches_copy_reads
        AFTER UPDATE OF user_a_read_at, user_b_read_at ON public.study_matches
        FOR EACH ROW EXECUTE FUNCTION public.copy_legacy_study_pair_reads();
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_study_message_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    chat public.conversations;
    pair_id BIGINT;
    is_authenticated BOOLEAN := current_setting('role', true) = 'authenticated';
BEGIN
    -- Take the foreign key locks before the conversation lock. Account
    -- deletion can already hold the account or match lock when it removes chat rows.
    PERFORM 1 FROM auth.users WHERE id = NEW.sender FOR KEY SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That sender was not found.' USING ERRCODE = '23503';
    END IF;

    IF NEW.conversation_id IS NULL THEN
        SELECT id INTO NEW.conversation_id
        FROM public.conversations
        WHERE match_id = NEW.match_id;
    END IF;

    SELECT match_id INTO pair_id FROM public.conversations WHERE id = NEW.conversation_id;
    IF NOT FOUND OR (NEW.match_id IS NOT NULL AND NEW.match_id IS DISTINCT FROM pair_id) THEN
        RAISE EXCEPTION 'new row violates row-level security policy for table "study_messages"'
            USING ERRCODE = '42501';
    END IF;
    IF pair_id IS NOT NULL THEN
        PERFORM 1 FROM public.study_matches WHERE id = pair_id FOR KEY SHARE;
    END IF;

    -- The update serializes message order with group joins and leaves.
    UPDATE public.conversations
    SET last_message_position = last_message_position + 1
    WHERE id = NEW.conversation_id
    RETURNING * INTO chat;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'new row violates row-level security policy for table "study_messages"'
            USING ERRCODE = '42501';
    END IF;

    NEW.match_id := chat.match_id;
    NEW.position := chat.last_message_position;
    IF is_authenticated THEN
        NEW.created_at := clock_timestamp();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_messages_assign_conversation ON public.study_messages;
CREATE TRIGGER study_messages_assign_conversation
BEFORE INSERT ON public.study_messages
FOR EACH ROW EXECUTE FUNCTION public.assign_study_message_conversation();

GRANT INSERT (conversation_id) ON public.study_messages TO authenticated;
REVOKE EXECUTE ON FUNCTION public.create_study_pair_conversation(),
    public.copy_legacy_study_pair_reads(), public.assign_study_message_conversation() FROM PUBLIC, anon, authenticated;

COMMIT;
