-- Study buddy chat: react to a message with any emoji, like Instagram.
-- Run after 20261208141000_chat_forwarding.sql. Safe to run twice.
--
-- Reactions are their own table (study_message_reactions): one per person per message, any emoji (never text),
-- only while the person can still post in the chat (not after an unmatch, block or report, not in a group they've
-- left or that's waiting for a second member). Taking one back sets it to null instead of
-- deleting the row. Supabase can't check who may see a deleted row and sends the delete to anyone listening, with
-- only its primary key, so the key is a plain number that says nothing about who reacted to what.
--
-- Your quick reactions (quick_reactions): the six one tap away. Anyone can change theirs under "Customize"; no
-- row means the defaults (DEFAULT_REACTIONS in frontend/src/lib/chatMessages.ts).
--
-- Who can see a reaction is whoever can read its message, which study_messages' own read policy decides (#137: an
-- active member, and only messages sent after their latest join). study_message_chat_open() is the one function
-- here that knows what an open chat is, and it asks the same question as sending a message.

-- Is this only emoji: the code point ranges emoji live in, plus the joiners, skin tones, flags and keycaps that
-- build the bigger ones (👍🏽, 🏳️‍🌈, 🇨🇦, 1️⃣), so a reaction can't be a word. 32 code points fits the longest.
CREATE OR REPLACE FUNCTION public.is_emoji(p_text TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT char_length(p_text) BETWEEN 1 AND 32
       AND p_text ~ '^([0-9#*]\uFE0F?\u20E3|[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2194-\u2199\u21A9\u21AA\u2300-\u23FF\u24C2\u25A0-\u25FF\u2600-\u27BF\u2934\u2935\u2B00-\u2BFF\u3030\u303D\u3297\u3299\U0001F000-\U0001FAFF\U000E0020-\U000E007F\uFE0F\u200D])+$';
$$;

CREATE TABLE IF NOT EXISTS public.study_message_reactions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    message_id BIGINT NOT NULL REFERENCES public.study_messages (id) ON DELETE CASCADE,
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    -- null once taken back
    emoji TEXT CHECK (public.is_emoji(emoji)),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (message_id, user_id)
);

-- Can the signed-in person react to this message: they can read it, and they could send a message in its chat
-- right now. Both come from 20261206120000_study_conversation_access.sql, so pair chats (open until an unmatch,
-- block or report) and groups (active members, once a second one has joined, and only on messages from after
-- they joined) follow the same rules as messages. Volatile like can_send_study_message(), which it calls.
CREATE OR REPLACE FUNCTION public.study_message_chat_open(p_message BIGINT)
RETURNS BOOLEAN
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.study_messages m
        WHERE m.id = p_message
          AND public.can_read_study_message(m.conversation_id, m.position)
          AND public.can_send_study_message(m.conversation_id)
    );
$$;

ALTER TABLE public.study_message_reactions ENABLE ROW LEVEL SECURITY;

-- Each policy asks study_messages, whose own policy decides who can read a message
DROP POLICY IF EXISTS "See reactions on messages you can read" ON public.study_message_reactions;
CREATE POLICY "See reactions on messages you can read"
ON public.study_message_reactions
FOR SELECT
TO authenticated
USING (EXISTS (SELECT 1 FROM public.study_messages m WHERE m.id = message_id));

DROP POLICY IF EXISTS "React to messages you can read" ON public.study_message_reactions;
DROP POLICY IF EXISTS "React in open chats" ON public.study_message_reactions;
CREATE POLICY "React in open chats"
ON public.study_message_reactions
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()) AND public.study_message_chat_open(message_id));

DROP POLICY IF EXISTS "Change your own reactions" ON public.study_message_reactions;
CREATE POLICY "Change your own reactions"
ON public.study_message_reactions
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()) AND public.study_message_chat_open(message_id))
WITH CHECK (user_id = (SELECT auth.uid()));

REVOKE ALL ON public.study_message_reactions FROM anon, authenticated;
GRANT SELECT ON public.study_message_reactions TO authenticated;
-- user_id comes from the login; updated_at is set below
GRANT INSERT (message_id, emoji), UPDATE (emoji) ON public.study_message_reactions TO authenticated;

CREATE OR REPLACE FUNCTION public.study_message_reactions_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_message_reactions_touch ON public.study_message_reactions;
CREATE TRIGGER study_message_reactions_touch
BEFORE INSERT OR UPDATE ON public.study_message_reactions
FOR EACH ROW EXECUTE FUNCTION public.study_message_reactions_touch();

CREATE OR REPLACE FUNCTION public.all_emoji(p_list TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT coalesce(bool_and(public.is_emoji(e)), false) FROM unnest(p_list) e;
$$;

CREATE TABLE IF NOT EXISTS public.quick_reactions (
    user_id UUID PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    emojis TEXT[] NOT NULL CHECK (
        cardinality(emojis) = 6
        AND array_position(emojis, NULL) IS NULL
        AND public.all_emoji(emojis)
    ),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.quick_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can see their own quick reactions" ON public.quick_reactions;
CREATE POLICY "Users can see their own quick reactions"
ON public.quick_reactions FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Users can save their own quick reactions" ON public.quick_reactions;
CREATE POLICY "Users can save their own quick reactions"
ON public.quick_reactions FOR INSERT TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Users can change their own quick reactions" ON public.quick_reactions;
CREATE POLICY "Users can change their own quick reactions"
ON public.quick_reactions FOR UPDATE TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

REVOKE ALL ON public.quick_reactions FROM anon, authenticated;
GRANT SELECT, INSERT (emojis), UPDATE (emojis) ON public.quick_reactions TO authenticated;

REVOKE EXECUTE ON FUNCTION public.study_message_reactions_touch() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.study_message_chat_open(BIGINT) FROM public, anon;
-- The reaction policies call this as the signed-in person
GRANT EXECUTE ON FUNCTION public.study_message_chat_open(BIGINT) TO authenticated;

-- Reactions appear without refreshing. The SELECT policy above still decides who gets which rows.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                   WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
                     AND tablename = 'study_message_reactions') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.study_message_reactions;
    END IF;
END $$;
