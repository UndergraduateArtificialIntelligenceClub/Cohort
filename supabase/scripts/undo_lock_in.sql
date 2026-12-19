-- Takes Lock in and course links back out of the database: everything 20270116100000_lock_in.sql and
-- 20270116110000_course_links.sql added. Nothing else is touched, because those two migrations only add things.
--
-- When to use it: the team decided not to keep Lock in (PR "Lock in, share cards and course links") after the
-- migrations were already run. Revert the frontend first, or the Lock in tab shows an error.
-- Every lock-in session is deleted with the table. Safe to run twice.
--
-- How to run: paste the whole file into Supabase → SQL Editor and run it.

BEGIN;

DROP FUNCTION IF EXISTS public.public_course(TEXT);
DROP FUNCTION IF EXISTS public.course_links_since();

DROP FUNCTION IF EXISTS public.lock_in_state();
DROP FUNCTION IF EXISTS public.lock_in_state_at(UUID, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.extend_lock_in(INT);
DROP FUNCTION IF EXISTS public.end_lock_in();
DROP FUNCTION IF EXISTS public.start_lock_in(INT, UUID, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.lock_in_days(UUID[], BOOLEAN, DATE, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.lock_in_minutes(TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.lock_in_circle(UUID);
-- lock_in_json() takes a row of the table, so it goes with it
DROP TABLE IF EXISTS public.lock_ins CASCADE;
DROP FUNCTION IF EXISTS public.lock_in_max_minutes();
DROP FUNCTION IF EXISTS public.lock_in_min_minutes();
DROP FUNCTION IF EXISTS public.lock_in_day_cap();
DROP FUNCTION IF EXISTS public.lock_in_streak_minutes();

COMMIT;
