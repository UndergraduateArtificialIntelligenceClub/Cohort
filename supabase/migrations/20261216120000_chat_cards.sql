-- Chat cards: stickers, shared deadlines and study sessions as messages. Run after 20261216110000_stickers.sql.
-- Safe to run twice.
--
-- content_kind says what a card message is:
-- - 'sticker':  sticker_id, one of the sender's own or saved stickers (20261216110000_stickers.sql).
-- - 'deadline': deadline_card, a copy of one of the sender's deadlines (course, title, date, time, category,
--               weight). A copy, not a link: the other person's "Add to my calendar" saves their own deadline, with
--               source_text saying it came from a chat, so it never counts as a date they typed in (classmate date
--               changes only count typed-in finals, and only link library "Use").
-- - 'session':  session_id, a study session planned in the chat (study_sessions below). Only plan_study_session()
--               can send one.
--
-- The database also writes a plain line into body for every card ("Sticker", "📅 CMPUT 174 · Lab 4 · Thu, Dec 10",
-- "📍 Study session · ..."). So the chat list's preview, a report's copy of the chat, and an older copy of the app
-- still open in a tab all show something sensible without knowing about cards. Cards can't be edited, only deleted;
-- deleting one clears it like any message (and cancels a session).
--
-- Who can see a card is whoever can read its message: study_messages' own read policy (#137) decides, and sessions
-- and their RSVPs ask it too.

-- ---------------------------------------------------------------------------------------------------
-- Study sessions
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.study_sessions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    conversation_id BIGINT NOT NULL REFERENCES public.conversations (id) ON DELETE CASCADE,
    created_by UUID REFERENCES auth.users (id) ON DELETE SET NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    -- Typed by people, so they never go in a push (they'd show on a lock screen)
    place TEXT CHECK (place IS NULL OR char_length(place) BETWEEN 1 AND 80),
    topic TEXT CHECK (topic IS NULL OR char_length(topic) BETWEEN 1 AND 120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    cancelled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS study_sessions_conversation_idx ON public.study_sessions (conversation_id, starts_at);
CREATE INDEX IF NOT EXISTS study_sessions_starts_idx ON public.study_sessions (starts_at) WHERE cancelled_at IS NULL;

CREATE TABLE IF NOT EXISTS public.study_session_rsvps (
    session_id BIGINT NOT NULL REFERENCES public.study_sessions (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    going BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- When the "starts in an hour" push went out to this person, so it goes once
    reminded_at TIMESTAMPTZ,
    PRIMARY KEY (session_id, user_id)
);

CREATE INDEX IF NOT EXISTS study_session_rsvps_user_idx ON public.study_session_rsvps (user_id);

-- ---------------------------------------------------------------------------------------------------
-- Card columns on messages
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE public.study_messages
    ADD COLUMN IF NOT EXISTS content_kind TEXT,
    ADD COLUMN IF NOT EXISTS deadline_card JSONB,
    ADD COLUMN IF NOT EXISTS session_id BIGINT REFERENCES public.study_sessions (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS study_messages_session_idx ON public.study_messages (session_id) WHERE session_id IS NOT NULL;

-- Is this a deadline card's shape: the fields the app shows, each checked like the deadlines table checks them
CREATE OR REPLACE FUNCTION public.is_deadline_card(p_card JSONB)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT jsonb_typeof(p_card) = 'object'
       AND (SELECT count(*) FROM jsonb_object_keys(p_card) k
            WHERE k NOT IN ('course', 'title', 'date', 'time', 'category', 'weight')) = 0
       AND jsonb_typeof(p_card -> 'title') = 'string'
       AND char_length(btrim(p_card ->> 'title')) BETWEEN 1 AND 200
       AND coalesce(p_card ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$'
       AND (p_card -> 'time' IS NULL OR jsonb_typeof(p_card -> 'time') = 'null'
            OR (p_card ->> 'time') ~ '^([01]\d|2[0-3]):[0-5]\d(:00)?$')
       AND (p_card -> 'course' IS NULL OR jsonb_typeof(p_card -> 'course') = 'null'
            OR (jsonb_typeof(p_card -> 'course') = 'string' AND char_length(p_card ->> 'course') BETWEEN 1 AND 40))
       AND (p_card ->> 'category') IN ('assignment', 'lab', 'quiz', 'midterm', 'final', 'other', 'personal')
       AND (p_card -> 'weight' IS NULL OR jsonb_typeof(p_card -> 'weight') = 'null'
            OR (jsonb_typeof(p_card -> 'weight') = 'number' AND (p_card ->> 'weight')::numeric BETWEEN 0 AND 100));
$$;

ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_card_check;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_card_check
    CHECK (
        (content_kind IS NULL AND sticker_id IS NULL AND deadline_card IS NULL AND session_id IS NULL)
        OR (content_kind = 'sticker' AND deadline_card IS NULL AND session_id IS NULL
            AND gif_id IS NULL AND file_path IS NULL)
        OR (content_kind = 'deadline' AND sticker_id IS NULL AND session_id IS NULL
            AND gif_id IS NULL AND file_path IS NULL AND public.is_deadline_card(deadline_card))
        OR (content_kind = 'session' AND sticker_id IS NULL AND deadline_card IS NULL
            AND gif_id IS NULL AND file_path IS NULL AND session_id IS NOT NULL)
    );

-- Same as 20261212100000_chat_edit_delete.sql's, plus the card columns
ALTER TABLE public.study_messages DROP CONSTRAINT IF EXISTS study_messages_deleted_check;
ALTER TABLE public.study_messages ADD CONSTRAINT study_messages_deleted_check
    CHECK (deleted_at IS NULL OR (
        body IS NULL AND gif_id IS NULL AND file_path IS NULL AND file_name IS NULL
        AND content_kind IS NULL AND sticker_id IS NULL AND deadline_card IS NULL AND session_id IS NULL
    ));

-- "Thu, Dec 10" and "Thu, Dec 10, 7:00 PM" for the plain lines
CREATE OR REPLACE FUNCTION public.card_day(p_date DATE)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT to_char(p_date, 'Dy, Mon FMDD');
$$;

-- The plain line a card message carries in body (see the top of this file)
CREATE OR REPLACE FUNCTION public.study_messages_cards()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    session public.study_sessions;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.sticker_id IS NOT NULL THEN
            NEW.content_kind := 'sticker';
        END IF;
        IF NEW.content_kind IS NULL THEN
            RETURN NEW;
        END IF;
        IF NEW.content_kind = 'sticker' THEN
            IF NEW.sticker_id IS NULL OR NOT public.can_use_sticker(NEW.sticker_id) THEN
                RAISE EXCEPTION 'You can only send your own or saved stickers.';
            END IF;
            NEW.body := 'Sticker';
        ELSIF NEW.content_kind = 'deadline' THEN
            IF NEW.deadline_card IS NULL OR NOT public.is_deadline_card(NEW.deadline_card) THEN
                RAISE EXCEPTION 'That deadline can''t be shared.';
            END IF;
            NEW.body := '📅 ' || concat_ws(' · ',
                NEW.deadline_card ->> 'course',
                NEW.deadline_card ->> 'title',
                public.card_day((NEW.deadline_card ->> 'date')::date));
        ELSIF NEW.content_kind = 'session' THEN
            -- Only plan_study_session() sends these
            IF coalesce(current_setting('cohort.planning_session', true), '') <> 'on' THEN
                RAISE EXCEPTION 'Plan a study session from the chat''s + menu.';
            END IF;
            SELECT * INTO session FROM public.study_sessions WHERE id = NEW.session_id;
            NEW.body := '📍 ' || concat_ws(' · ',
                'Study session',
                to_char(session.starts_at AT TIME ZONE 'America/Edmonton', 'Dy, Mon FMDD, FMHH12:MI AM'),
                session.place);
        ELSE
            RAISE EXCEPTION 'That kind of message isn''t supported. Reload Cohort to get the newest version.';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE: deleting a card clears it, and deleting a session's card cancels the session
    IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
        IF OLD.session_id IS NOT NULL THEN
            UPDATE public.study_sessions SET cancelled_at = coalesce(cancelled_at, now()) WHERE id = OLD.session_id;
        END IF;
        NEW.content_kind := NULL;
        NEW.sticker_id := NULL;
        NEW.deadline_card := NULL;
        NEW.session_id := NULL;
        RETURN NEW;
    END IF;
    IF OLD.content_kind IS NOT NULL AND NEW.body IS DISTINCT FROM OLD.body THEN
        RAISE EXCEPTION 'Only text messages can be edited.';
    END IF;
    RETURN NEW;
END;
$$;

-- Runs after study_messages_before_insert / _before_update (triggers on one table fire in name order)
DROP TRIGGER IF EXISTS study_messages_cards ON public.study_messages;
CREATE TRIGGER study_messages_cards
BEFORE INSERT OR UPDATE ON public.study_messages
FOR EACH ROW EXECUTE FUNCTION public.study_messages_cards();

REVOKE EXECUTE ON FUNCTION public.study_messages_cards() FROM public, anon, authenticated;

GRANT INSERT (content_kind, sticker_id, deadline_card) ON public.study_messages TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Sessions: read through their message, written only through the functions below
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE public.study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_session_rsvps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "See sessions planned in messages you can read" ON public.study_sessions;
CREATE POLICY "See sessions planned in messages you can read"
ON public.study_sessions FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.study_messages m WHERE m.session_id = id));

DROP POLICY IF EXISTS "See who's going to sessions you can see" ON public.study_session_rsvps;
CREATE POLICY "See who's going to sessions you can see"
ON public.study_session_rsvps FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.study_sessions s WHERE s.id = session_id));

REVOKE ALL ON public.study_sessions, public.study_session_rsvps FROM anon, authenticated;
GRANT SELECT (id, conversation_id, created_by, starts_at, place, topic, created_at, cancelled_at)
    ON public.study_sessions TO authenticated;
GRANT SELECT (session_id, user_id, going, updated_at) ON public.study_session_rsvps TO authenticated;

-- Plan a study session in a chat I can send in: saves it, marks me going and posts its card. At most 5 upcoming
-- sessions per chat, from 10 minutes ago to 60 days ahead. Returns the card's message id.
CREATE OR REPLACE FUNCTION public.plan_study_session(
    p_conversation BIGINT, p_starts_at TIMESTAMPTZ, p_place TEXT, p_topic TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    place TEXT := nullif(btrim(coalesce(p_place, '')), '');
    topic TEXT := nullif(btrim(coalesce(p_topic, '')), '');
    new_session BIGINT;
    message BIGINT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF NOT public.can_send_study_message(p_conversation) THEN
        RAISE EXCEPTION 'This chat can''t take messages right now.';
    END IF;
    IF p_starts_at IS NULL OR p_starts_at < now() - interval '10 minutes' THEN
        RAISE EXCEPTION 'Pick a time that hasn''t passed.';
    END IF;
    IF p_starts_at > now() + interval '60 days' THEN
        RAISE EXCEPTION 'Pick a time in the next 60 days.';
    END IF;
    IF char_length(place) > 80 OR char_length(topic) > 120 THEN
        RAISE EXCEPTION 'That''s too long.';
    END IF;
    IF (
        SELECT count(*) FROM public.study_sessions s
        WHERE s.conversation_id = p_conversation AND s.cancelled_at IS NULL AND s.starts_at > now()
    ) >= 5 THEN
        RAISE EXCEPTION 'This chat already has 5 sessions coming up. Cancel one first.';
    END IF;

    INSERT INTO public.study_sessions (conversation_id, created_by, starts_at, place, topic)
    VALUES (p_conversation, me, p_starts_at, place, topic)
    RETURNING id INTO new_session;
    INSERT INTO public.study_session_rsvps (session_id, user_id, going) VALUES (new_session, me, TRUE);

    PERFORM set_config('cohort.planning_session', 'on', true);
    INSERT INTO public.study_messages (conversation_id, sender, content_kind, session_id)
    VALUES (p_conversation, me, 'session', new_session)
    RETURNING id INTO message;
    PERFORM set_config('cohort.planning_session', 'off', true);
    RETURN message;
END;
$$;

-- Going or not, while the session hasn't started more than 2 hours ago and the chat can still take messages
CREATE OR REPLACE FUNCTION public.rsvp_study_session(p_session BIGINT, p_going BOOLEAN)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    session public.study_sessions;
BEGIN
    SELECT * INTO session FROM public.study_sessions WHERE id = p_session;
    IF NOT FOUND OR NOT EXISTS (
        SELECT 1 FROM public.study_messages m
        WHERE m.session_id = p_session AND public.can_read_study_message(m.conversation_id, m.position)
    ) THEN
        RAISE EXCEPTION 'That session was not found.';
    END IF;
    IF session.cancelled_at IS NOT NULL THEN
        RAISE EXCEPTION 'That session was cancelled.';
    END IF;
    IF session.starts_at < now() - interval '2 hours' THEN
        RAISE EXCEPTION 'That session is over.';
    END IF;
    IF NOT public.can_send_study_message(session.conversation_id) THEN
        RAISE EXCEPTION 'This chat can''t take messages right now.';
    END IF;
    INSERT INTO public.study_session_rsvps (session_id, user_id, going, updated_at)
    VALUES (p_session, me, coalesce(p_going, FALSE), now())
    ON CONFLICT (session_id, user_id) DO UPDATE SET going = EXCLUDED.going, updated_at = now();
END;
$$;

-- Only whoever planned it can cancel it. The card stays and says it was cancelled.
CREATE OR REPLACE FUNCTION public.cancel_study_session(p_session BIGINT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.study_sessions
    SET cancelled_at = now()
    WHERE id = p_session AND created_by = auth.uid() AND cancelled_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only whoever planned a session can cancel it.';
    END IF;
END;
$$;

-- Sessions I'm going to, from p_from on, for the calendar. Only in chats I'm still in (a session's card has to be
-- readable, which the read policy decides, so a group I left or a chat that ended drops off). label is what the
-- chat list calls the chat: their first name, or the group's name.
CREATE OR REPLACE FUNCTION public.my_study_sessions(p_from DATE)
RETURNS TABLE (
    id BIGINT, conversation_id BIGINT, course TEXT, label TEXT, starts_at TIMESTAMPTZ, place TEXT, topic TEXT,
    going INT, planned_by_me BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT s.id, s.conversation_id, chat.course, chat.label, s.starts_at, s.place, s.topic,
           (SELECT count(*)::int FROM public.study_session_rsvps r WHERE r.session_id = s.id AND r.going),
           s.created_by = auth.uid()
    FROM public.study_sessions s
    JOIN public.study_session_rsvps mine ON mine.session_id = s.id AND mine.user_id = auth.uid() AND mine.going
    JOIN public.my_study_conversations() chat ON chat.conversation_id = s.conversation_id
    WHERE s.cancelled_at IS NULL
      AND (s.starts_at AT TIME ZONE 'America/Edmonton')::date >= p_from
      AND EXISTS (
          SELECT 1 FROM public.study_messages m
          WHERE m.session_id = s.id AND public.can_read_study_message(m.conversation_id, m.position)
      )
    ORDER BY s.starts_at;
$$;

REVOKE EXECUTE ON FUNCTION public.plan_study_session(BIGINT, TIMESTAMPTZ, TEXT, TEXT),
    public.rsvp_study_session(BIGINT, BOOLEAN), public.cancel_study_session(BIGINT),
    public.my_study_sessions(DATE) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.plan_study_session(BIGINT, TIMESTAMPTZ, TEXT, TEXT),
    public.rsvp_study_session(BIGINT, BOOLEAN), public.cancel_study_session(BIGINT),
    public.my_study_sessions(DATE) TO authenticated;
