-- To-do lists: "To do today" and "To remember" next to the calendar. Run after 20261201140000_study_buddy_inbox.sql.
-- Safe to run twice.
--
-- Deliberately not in public.deadlines. A to-do has no date, course or weight, and it must never reach the things
-- that read deadlines: reminders, hell week, study buddy, the course library and the launch metrics.
--
-- list     'today' has no date on purpose: whatever isn't ticked off is simply still there tomorrow.
-- done_at  When it was ticked off. The app shows it crossed out until that day ends, then deletes it
--          (loadTodos in frontend/src/lib/todos.ts), so old to-dos don't pile up in the database.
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

CREATE INDEX IF NOT EXISTS todos_user_id_idx ON public.todos (user_id);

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
GRANT INSERT (list, body), UPDATE (list, done_at) ON public.todos TO authenticated;
