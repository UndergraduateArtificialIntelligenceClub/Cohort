-- When each deadline was ticked done.
-- Run after 20261124120000_due_times.sql. Safe to run twice.
--
-- Until now a deadline only knew whether it was done, not when. Term wrapped (the end-of-term summary) wants
-- to say things like "you finished 12 things the night before", and that needs the time. It can't be worked
-- out later, so it's recorded from now on. Deadlines ticked before this ran have no time, and wrapped just
-- leaves those out of the timing numbers.
--
-- The database fills it in, so the app doesn't send it and nobody can make one up:
--   ticked done      done_at = now
--   unticked         done_at = null
--   any other edit   done_at stays as it was
-- Nothing reads it yet except term wrapped. It isn't shared with anyone.

ALTER TABLE public.deadlines ADD COLUMN IF NOT EXISTS done_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.stamp_done_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NOT NEW.done THEN
        NEW.done_at := NULL;
    ELSIF TG_OP = 'INSERT' THEN
        NEW.done_at := now();
    ELSIF NOT OLD.done THEN
        NEW.done_at := now();
    ELSE
        -- Still done: keep the first time, whatever the update sent
        NEW.done_at := OLD.done_at;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deadlines_stamp_done_at ON public.deadlines;
CREATE TRIGGER deadlines_stamp_done_at
BEFORE INSERT OR UPDATE ON public.deadlines
FOR EACH ROW EXECUTE FUNCTION public.stamp_done_at();
