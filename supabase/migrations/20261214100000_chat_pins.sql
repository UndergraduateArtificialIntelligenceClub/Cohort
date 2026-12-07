-- Pinned chats: keep a buddy, a friend or a study group at the top of your Study buddy list, like WhatsApp.
-- Run after 20261213100000_chat_mark_unread.sql. Safe to run twice.
--
-- A pin is one person's own: a row says "this person pinned this chat", and nobody else can see it, not even the
-- people in the chat. It names a conversation, so it works the same for pair chats, friends and groups, and it
-- stays when a study buddy chat becomes a friend chat (20261214110000_befriend_study_buddy.sql keeps the same
-- conversation).
--
-- Pinning goes through pin_study_conversation(), which only pins a chat you're in now. The app only shows pins of
-- chats in your inbox, so a pin of a chat you left is ignored (and back if you rejoin the group). Deleting the chat
-- or your account deletes the pin. Pinning on one device updates your other open ones (study_conversation_refresh).

BEGIN;

CREATE TABLE IF NOT EXISTS public.study_chat_pins (
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    conversation_id BIGINT NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
    pinned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, conversation_id)
);

-- For the cascade when a conversation is deleted
CREATE INDEX IF NOT EXISTS study_chat_pins_conversation_idx ON public.study_chat_pins (conversation_id);

ALTER TABLE public.study_chat_pins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can see their own pins" ON public.study_chat_pins;
CREATE POLICY "Users can see their own pins"
ON public.study_chat_pins FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

-- Read directly; pinning and unpinning only through the function below
REVOKE ALL ON public.study_chat_pins FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.study_chat_pins TO authenticated;

CREATE OR REPLACE FUNCTION public.pin_study_conversation(p_conversation_id BIGINT, p_pinned BOOLEAN)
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

    IF p_pinned THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.conversation_members
            WHERE conversation_id = p_conversation_id AND user_id = me AND left_at IS NULL
        ) THEN
            RAISE EXCEPTION 'This chat is no longer available.';
        END IF;
        INSERT INTO public.study_chat_pins (user_id, conversation_id)
        VALUES (me, p_conversation_id)
        ON CONFLICT (user_id, conversation_id) DO NOTHING;
    ELSE
        DELETE FROM public.study_chat_pins WHERE user_id = me AND conversation_id = p_conversation_id;
    END IF;

    -- My other devices load the list again
    PERFORM public.refresh_study_conversations(ARRAY[me]);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.pin_study_conversation(BIGINT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pin_study_conversation(BIGINT, BOOLEAN) TO authenticated;

COMMIT;
