-- Google Calendar sync: a student connects their Google account once, and from then on
--   * their Cohort dates are copied into a calendar called "Cohort" that Cohort makes in their Google account, and
--   * the one-time events in the Google calendars they own come into Cohort as personal dates.
-- The backend does the syncing (backend/google_calendar.py). The upload-a-file import from #160 stays for
-- Apple Calendar, Outlook and anyone who doesn't want to connect.
--
-- Google's refresh token is a key to the student's calendar, so neither table can be read or written by the
-- app at all: only the backend, with the service role. The app learns whether it's connected from
-- google_calendar_status(), which never returns the token.
--
-- Safe to run twice.

-- One row per connected student
CREATE TABLE IF NOT EXISTS public.google_calendar_connections (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    google_email TEXT,                     -- which Google account, shown on Manage account
    refresh_token TEXT NOT NULL,
    cohort_calendar_id TEXT,               -- the "Cohort" calendar in their Google account, made on the first sync
    syncing_since TIMESTAMPTZ,             -- set while a sync runs, so two tabs don't copy everything twice
    last_synced_at TIMESTAMPTZ,
    -- Google stopped accepting the token: they removed Cohort in their Google account settings, or changed
    -- their password. Manage account asks them to connect again.
    needs_reconnect BOOLEAN NOT NULL DEFAULT FALSE,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Google events that came into Cohort, and the personal date each became. "synced" is the event's title, day
-- and time as last brought in, so a sync can tell whether it changed in Google (copy the change over) or only
-- in Cohort (leave the student's edit alone).
-- When the student deletes that date in Cohort, deadline_id becomes null and the row stays, so the event
-- isn't brought back on the next sync. It's removed once the event is gone from Google too.
CREATE TABLE IF NOT EXISTS public.google_calendar_links (
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    calendar_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    deadline_id UUID REFERENCES public.deadlines(id) ON DELETE SET NULL,
    synced TEXT NOT NULL,
    PRIMARY KEY (user_id, calendar_id, event_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS google_calendar_links_deadline_key
    ON public.google_calendar_links (deadline_id) WHERE deadline_id IS NOT NULL;

-- Row-level security with no policies, and no table rights: the app can't read either table.
ALTER TABLE public.google_calendar_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_calendar_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.google_calendar_connections FROM anon, authenticated;
REVOKE ALL ON public.google_calendar_links FROM anon, authenticated;

-- What Manage account and the Upload page show. No row means not connected.
CREATE OR REPLACE FUNCTION public.google_calendar_status()
RETURNS TABLE (google_email TEXT, last_synced_at TIMESTAMPTZ, needs_reconnect BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT c.google_email, c.last_synced_at, c.needs_reconnect
    FROM public.google_calendar_connections c
    WHERE c.user_id = auth.uid();
$$;

REVOKE EXECUTE ON FUNCTION public.google_calendar_status() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.google_calendar_status() TO authenticated;

-- The backend calls this before a sync. It returns the connection only when no other sync for this student
-- started in the last ten minutes, and marks this one as running. A first sync copies every date one at a time,
-- so it can take a few minutes. A sync that crashed is retried after ten minutes, and syncing again is harmless.
CREATE OR REPLACE FUNCTION public.claim_google_calendar_sync(p_user UUID)
RETURNS SETOF public.google_calendar_connections
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE public.google_calendar_connections
    SET syncing_since = now()
    WHERE user_id = p_user
      AND NOT needs_reconnect
      AND (syncing_since IS NULL OR syncing_since < now() - interval '10 minutes')
    RETURNING *;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_google_calendar_sync(UUID) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_google_calendar_sync(UUID) TO service_role;
