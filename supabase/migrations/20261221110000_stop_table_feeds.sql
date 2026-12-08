-- Stop Realtime watching whole tables, now that the app listens on private channels instead
-- (20261221100000_live_pings.sql). Run after that one, once the frontend that uses the channels is live: the old
-- frontend only updates live through these tables, and tabs opened before the deploy stop updating live until
-- they're refreshed. Safe to run twice.
--
-- While these tables are in the supabase_realtime publication, anyone logged in could still subscribe to their
-- changes (an old copy of the app, or someone poking at the API), and every change would be checked against each of
-- those listeners again. Taking them out means no one can.
--
-- study_conversation_refresh is still written by refresh_study_conversations(); nothing listens to it any more,
-- and it's one small row per person.

BEGIN;

DO $$
DECLARE
    feed TEXT;
BEGIN
    FOREACH feed IN ARRAY ARRAY['study_matches', 'study_messages', 'study_message_reactions', 'study_conversation_refresh'] LOOP
        IF EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = feed
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', feed);
        END IF;
    END LOOP;
END;
$$;

COMMIT;
