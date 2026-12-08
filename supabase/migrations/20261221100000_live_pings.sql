-- Live updates over one private channel per person, instead of Realtime watching whole tables. Run after
-- 20261220100000_fair_quests_solid_rare.sql. Safe to run twice.
--
-- Until now the app listened to Postgres Changes on study_messages, study_matches, study_message_reactions and
-- study_conversation_refresh, mostly with no filter. Supabase checks each change against every listener's read
-- policy, one change at a time, so every chat message cost a database read for everyone with Cohort open, not just
-- the people in that chat. That stops keeping up long before Realtime's connection limit, and a bigger database
-- doesn't help because the changes go through one at a time. Supabase recommends Broadcast for anything that has to scale.
--
-- Now the database sends a small ping to the private channel "user:<id>" of each person a change concerns, with
-- realtime.send(). A ping only says which chat and which message changed, never what it says. The app then loads
-- it through the usual tables, so study_messages' read policy still decides who sees what (CLAUDE.md, "Chat
-- messages"). Message and reaction pings only go to people who can read the message
-- (study_conversation_message_visible(), the rule behind that policy), so not even a message id gets past a
-- group's join boundary (#137).
--
--   refresh          your chats or invitations changed: reload the inbox. Sent by refresh_study_conversations()
--                    (members joining or leaving, invitations, group changes, pins, reads) and by any change to
--                    a study_matches row of yours.
--   message          {conversation_id, message_id}: a new message.
--   message_changed  {conversation_id, message_id}: a message was edited or deleted.
--   reaction         {conversation_id, message_id}: a reaction on that message was added, changed or taken back.
--
-- The policy on realtime.messages below lets each person join only their own "user:<id>". There's no INSERT
-- policy, so nobody can send on a channel from the app; only these triggers can.
--
-- The old table feeds keep working until 20261221110000_stop_table_feeds.sql, so copies of the app opened before
-- the update still update live. Run that one once the new frontend is live.

BEGIN;

-- Sends one ping to each person. Not callable from the app (see the REVOKE at the end): only the triggers and
-- functions here, which run as their owner, call it.
CREATE OR REPLACE FUNCTION public.live_ping(p_users UUID[], p_event TEXT, p_payload JSONB DEFAULT '{}'::JSONB)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    person UUID;
BEGIN
    FOR person IN SELECT DISTINCT u FROM unnest(p_users) AS u WHERE u IS NOT NULL LOOP
        -- realtime.send() catches its own errors, so a ping that can't be sent never stops the message or reaction
        PERFORM realtime.send(p_payload, p_event, 'user:' || person::TEXT, true);
    END LOOP;
END;
$$;

-- Same as in 20261206120000_study_conversation_access.sql, plus the ping. The revision row stays for copies of the
-- app from before this update, which watch it.
CREATE OR REPLACE FUNCTION public.refresh_study_conversations(p_users UUID[])
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
    INSERT INTO public.study_conversation_refresh (user_id)
    SELECT id FROM auth.users WHERE id = ANY (p_users) ORDER BY id
    ON CONFLICT (user_id) DO UPDATE SET revision = public.study_conversation_refresh.revision + 1;
    SELECT public.live_ping(p_users, 'refresh');
$$;

-- Who should hear about this message: active members who can read it. A new message is after everyone's join, so
-- that's every active member; an edit to an old one skips people who joined the group after it.
CREATE OR REPLACE FUNCTION public.study_message_audience(p_conversation_id BIGINT, p_position BIGINT)
RETURNS UUID[]
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT coalesce(array_agg(member.user_id), '{}')
    FROM public.conversation_members member
    WHERE member.conversation_id = p_conversation_id
      AND public.study_conversation_message_visible(p_conversation_id, p_position, member.user_id);
$$;

CREATE OR REPLACE FUNCTION public.ping_on_study_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.live_ping(
        public.study_message_audience(NEW.conversation_id, NEW.position),
        CASE WHEN TG_OP = 'INSERT' THEN 'message' ELSE 'message_changed' END,
        jsonb_build_object('conversation_id', NEW.conversation_id, 'message_id', NEW.id)
    );
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS study_messages_ping_insert ON public.study_messages;
CREATE TRIGGER study_messages_ping_insert
AFTER INSERT ON public.study_messages
FOR EACH ROW EXECUTE FUNCTION public.ping_on_study_message();

DROP TRIGGER IF EXISTS study_messages_ping_update ON public.study_messages;
CREATE TRIGGER study_messages_ping_update
AFTER UPDATE ON public.study_messages
FOR EACH ROW
WHEN (OLD.* IS DISTINCT FROM NEW.*)
EXECUTE FUNCTION public.ping_on_study_message();

-- Reactions are never deleted by the app (taking one back sets emoji to null), so inserts and updates are enough
CREATE OR REPLACE FUNCTION public.ping_on_study_message_reaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    chat BIGINT;
    pos BIGINT;
BEGIN
    SELECT m.conversation_id, m.position INTO chat, pos FROM public.study_messages m WHERE m.id = NEW.message_id;
    IF chat IS NOT NULL THEN
        PERFORM public.live_ping(
            public.study_message_audience(chat, pos),
            'reaction',
            jsonb_build_object('conversation_id', chat, 'message_id', NEW.message_id)
        );
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS study_message_reactions_ping ON public.study_message_reactions;
CREATE TRIGGER study_message_reactions_ping
AFTER INSERT OR UPDATE ON public.study_message_reactions
FOR EACH ROW EXECUTE FUNCTION public.ping_on_study_message_reaction();

-- The inbox used to reload on any change to a match of yours (a new match, an unmatch, a friend request)
CREATE OR REPLACE FUNCTION public.ping_on_study_match()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM public.live_ping(ARRAY[
        coalesce(NEW.user_a, OLD.user_a), coalesce(NEW.user_b, OLD.user_b)
    ], 'refresh');
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS study_matches_ping ON public.study_matches;
CREATE TRIGGER study_matches_ping
AFTER INSERT OR UPDATE OR DELETE ON public.study_matches
FOR EACH ROW EXECUTE FUNCTION public.ping_on_study_match();

-- Join only your own channel. Realtime checks this when the app joins (and again when its login token renews).
DROP POLICY IF EXISTS "People receive their own live pings" ON realtime.messages;
CREATE POLICY "People receive their own live pings" ON realtime.messages
FOR SELECT TO authenticated
USING (
    realtime.messages.extension = 'broadcast'
    AND (SELECT realtime.topic()) = 'user:' || (SELECT auth.uid())::TEXT
);

REVOKE EXECUTE ON FUNCTION public.live_ping(UUID[], TEXT, JSONB), public.study_message_audience(BIGINT, BIGINT),
    public.ping_on_study_message(), public.ping_on_study_message_reaction(), public.ping_on_study_match()
    FROM PUBLIC, anon, authenticated;

COMMIT;
