-- Keep the parser backend awake.
--
-- The backend runs on Render's free plan, which puts a service to sleep after 15 minutes without a request.
-- The next upload then waits up to a minute while it starts again, which looks like the app is broken.
-- pg_cron already runs here for notifications, so it also sends the backend a request every 10 minutes:
-- GET /, which only answers "Backend is alive" and never calls Gemini, so it costs no parse quota.
--
-- Free plan hours: Render gives 750 free instance hours a month per workspace, and one service awake all
-- month uses at most 744. If the workspace gets a second free service, the two together run out before the
-- month ends. Then turn this off (the SQL is in docs/how-it-works.md, "Keeping the backend awake").
--
-- Setup: one Vault secret with the backend's address (Supabase dashboard → Project Settings → Vault):
--   cohort_backend_url   https://<service>.onrender.com
-- Without it the job quietly does nothing, so this is safe to run on staging or before setup is finished.
-- Safe to run twice: the function is replaced and cron.schedule replaces a job with the same name.
--
-- This file was 20261207100000_backend_heartbeat.sql, the same timestamp as 20261207100000_rewards.sql. The
-- Supabase CLI keys migrations by timestamp and stops at the second one, so it got its own. It still runs just
-- before rewards, as it did. If you already ran it under the old name, there's nothing to do.

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.ping_backend()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    backend_url TEXT;
BEGIN
    SELECT decrypted_secret INTO backend_url FROM vault.decrypted_secrets WHERE name = 'cohort_backend_url';
    IF backend_url IS NULL OR btrim(backend_url) = '' THEN
        RETURN;
    END IF;

    -- pg_net sends it in the background, so the cron job never waits on Render.
    -- A minute is enough for a cold start; the answer itself isn't used.
    PERFORM net.http_get(
        url := rtrim(btrim(backend_url), '/') || '/',
        timeout_milliseconds := 60000
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ping_backend() FROM public, anon, authenticated;

-- Every 10 minutes, inside Render's 15, with room for a late run
SELECT cron.schedule('cohort-backend-heartbeat', '*/10 * * * *', 'SELECT public.ping_backend()');
