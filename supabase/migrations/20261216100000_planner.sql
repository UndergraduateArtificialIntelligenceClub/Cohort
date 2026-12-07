-- Day planner: "Today" and "Later" lists next to the calendar. Run after 20261215100000_tick_late_on_time.sql.
-- Safe to run twice.
--
-- Built from the to-do lists on feat/todo-list (#126, never merged), plus the planner part:
-- - deadline_id: "Add to today" on a deadline puts "Work on <it>" on today's list. It's a plan to work on the
--   deadline, not the deadline itself, so ticking it never ticks the deadline (and never counts for the streak).
-- - at: an optional time today (Edmonton wall clock, like deadlines.time). The app orders the list by it.
--
-- Deliberately not in public.deadlines. A to-do has no date, course or weight, and it must never reach the things
-- that read deadlines: reminders, hell week, study buddy, the course library, streaks and the launch metrics.
--
-- list     'today' has no date on purpose: whatever isn't ticked off is simply still there tomorrow.
-- done_at  When it was ticked off. The app shows it crossed out until that Edmonton day ends, then deletes it
--          (loadTodos in frontend/src/lib/todos.ts), so old to-dos don't pile up.
--
-- Only the person who wrote a to-do can read, change or delete it. Rows are deleted with the account (#85).

CREATE TABLE IF NOT EXISTS public.todos (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    list TEXT NOT NULL CHECK (list IN ('today', 'remember')),
    -- Same limit as MAX_TODO in frontend/src/lib/todos.ts
    body TEXT NOT NULL CHECK (body ~ '\S' AND char_length(body) <= 200),
    done_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.todos
    ADD COLUMN IF NOT EXISTS deadline_id UUID REFERENCES public.deadlines (id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS at TIME;

CREATE INDEX IF NOT EXISTS todos_user_id_idx ON public.todos (user_id);
-- One "Work on" per deadline per list, so pressing "Add to today" twice doesn't add it twice
CREATE UNIQUE INDEX IF NOT EXISTS todos_one_per_deadline_idx ON public.todos (user_id, deadline_id, list)
    WHERE deadline_id IS NOT NULL AND done_at IS NULL;

-- A to-do can only point at one of your own deadlines
CREATE OR REPLACE FUNCTION public.todos_check_deadline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.deadline_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.deadlines d WHERE d.id = NEW.deadline_id AND d.user_id = NEW.user_id
    ) THEN
        RAISE EXCEPTION 'That deadline was not found.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS todos_check_deadline ON public.todos;
CREATE TRIGGER todos_check_deadline
BEFORE INSERT OR UPDATE OF deadline_id ON public.todos
FOR EACH ROW EXECUTE FUNCTION public.todos_check_deadline();

REVOKE EXECUTE ON FUNCTION public.todos_check_deadline() FROM public, anon, authenticated;

ALTER TABLE public.todos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read their own to-dos" ON public.todos;
CREATE POLICY "Users can read their own to-dos"
ON public.todos
FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can add their own to-dos" ON public.todos;
CREATE POLICY "Users can add their own to-dos"
ON public.todos
FOR INSERT
TO authenticated
WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can change their own to-dos" ON public.todos;
CREATE POLICY "Users can change their own to-dos"
ON public.todos
FOR UPDATE
TO authenticated
USING ((SELECT auth.uid()) = user_id)
WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own to-dos" ON public.todos;
CREATE POLICY "Users can delete their own to-dos"
ON public.todos
FOR DELETE
TO authenticated
USING ((SELECT auth.uid()) = user_id);

-- user_id, id and created_at are always filled in by the database, so they can't be faked
REVOKE ALL ON public.todos FROM anon, authenticated;
GRANT SELECT, DELETE ON public.todos TO authenticated;
GRANT INSERT (list, body, deadline_id, at), UPDATE (list, body, done_at, at) ON public.todos TO authenticated;
