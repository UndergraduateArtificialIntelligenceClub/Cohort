-- Catching up after joining partway through a term: ticking off what was due before you were on Cohort.
-- Run after 20261214130000_friend_request_notifications.sql. Safe to run twice.
--
-- Someone who joins in week 6 uploads their syllabi, and every assignment from weeks 1 to 5 shows as late. Ticking
-- them stamped done_at = now (20261203130000_done_at.sql), which on_time() counts as late, so catching up broke
-- their streak, emptied "Last week: all 6 on time" and made term wrapped call them late, for work they did before
-- they joined. The calendar now has "Tick all" on its late list for exactly this, which made it matter more.
--
-- A deadline added to Cohort after its due day (Edmonton) couldn't have been ticked on time here, so ticking it
-- leaves done_at null: the same benefit of the doubt as ticks from before done_at was recorded (on_time() counts
-- null as on time, and term wrapped leaves it out of its timing numbers). One that was on the calendar in time and
-- ticked late still gets done_at = now and counts as late, as before.
--
-- The app shows the same answer the moment something is ticked: addedAfterDue() in frontend/src/lib/rewards.ts.
-- Change both together.
--
-- A copy of stamp_done_at() from 20261203130000_done_at.sql with only that rule added. This is now the newest copy.

CREATE OR REPLACE FUNCTION public.stamp_done_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NOT NEW.done THEN
        NEW.done_at := NULL;
    ELSIF TG_OP = 'INSERT' OR NOT OLD.done THEN
        -- Added after it was due: no time, which counts as on time
        NEW.done_at := CASE
            WHEN (NEW.created_at AT TIME ZONE 'America/Edmonton')::date > NEW.date THEN NULL
            ELSE now()
        END;
    ELSE
        -- Still done: keep the first time, whatever the update sent
        NEW.done_at := OLD.done_at;
    END IF;
    RETURN NEW;
END;
$$;

-- The trigger itself is unchanged (20261203130000_done_at.sql); it calls the function by name
