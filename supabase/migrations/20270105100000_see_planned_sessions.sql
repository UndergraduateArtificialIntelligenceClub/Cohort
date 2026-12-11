-- Fix: a planned study session's card said "Loading session…" forever, for everyone in the chat.
--
-- The read policy on study_sessions (20261216120000_chat_cards.sql) was
--     EXISTS (SELECT 1 FROM public.study_messages m WHERE m.session_id = id)
-- Inside that subquery the bare `id` means the message's own id (study_messages has an id column too), not the
-- session's, so it only matched a message whose session_id happened to equal its own id: in practice nobody could
-- read any session. With no session, the card never stopped loading, and nobody could see who was going either,
-- since study_session_rsvps' policy reads through this one.
--
-- Naming the table fixes it. The subquery still runs under study_messages' own read policy, so a session is seen
-- by exactly the people who can read its card in the chat (active members, messages after their latest join), as
-- CLAUDE.md's chat rule asks.
--
-- Safe to run twice.

DROP POLICY IF EXISTS "See sessions planned in messages you can read" ON public.study_sessions;
CREATE POLICY "See sessions planned in messages you can read"
ON public.study_sessions FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.study_messages m WHERE m.session_id = study_sessions.id));
