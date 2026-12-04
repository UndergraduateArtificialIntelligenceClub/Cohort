-- The course library no longer shows who shared an entry or who reported a mistake, even as an id.
-- Run after 20261204100000_review_fixes.sql, and AFTER the frontend that goes with it is deployed: the older
-- frontend reads the two columns this hides, and its library search would fail. Safe to run twice.
--
-- Cohort says the library never shows who uploaded something. On screen that was true, but every logged-in
-- user could read each entry's uploaded_by through the API. It's only an id, but a study buddy has that id for
-- their match, so they could list every course their match had shared; and grouping entries by it showed
-- which courses one unnamed person takes. In the same way the person who shared an entry could read
-- reported_by on its mistake reports, where the Privacy Policy says "not who sent it".
--
-- Now:
--   shared_syllabi           everything but uploaded_by can be read. my_library_entries() says which are mine.
--   shared_syllabus_reports  only the message can be read. library_reports() adds "is this one mine", and
--                            report_library_mistake() files one. Dismissing or withdrawing a report is
--                            still a plain delete, allowed by the same policy as before.

REVOKE SELECT ON public.shared_syllabi FROM authenticated;
GRANT SELECT (id, course, search_key, instructor, deadlines, use_count, created_at, updated_at, last_deadline)
    ON public.shared_syllabi TO authenticated;

REVOKE SELECT, INSERT, UPDATE ON public.shared_syllabus_reports FROM authenticated;
GRANT SELECT (id, syllabus_id, message, created_at) ON public.shared_syllabus_reports TO authenticated;

-- The library entries I shared
CREATE OR REPLACE FUNCTION public.my_library_entries()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT s.id FROM public.shared_syllabi s WHERE s.uploaded_by = auth.uid();
$$;

-- The mistake reports I can see on these entries: mine, and any on entries I shared. Never who sent one.
CREATE OR REPLACE FUNCTION public.library_reports(p_ids UUID[])
RETURNS TABLE (id UUID, syllabus_id UUID, message TEXT, created_at TIMESTAMPTZ, mine BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT r.id, r.syllabus_id, r.message, r.created_at, r.reported_by = auth.uid()
    FROM public.shared_syllabus_reports r
    JOIN public.shared_syllabi s ON s.id = r.syllabus_id
    WHERE r.syllabus_id = ANY (p_ids)
      AND auth.uid() IS NOT NULL
      AND (r.reported_by = auth.uid() OR s.uploaded_by = auth.uid())
    ORDER BY r.created_at DESC;
$$;

-- File my report on an entry, or replace the one I already filed
CREATE OR REPLACE FUNCTION public.report_library_mistake(p_syllabus UUID, p_message TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF btrim(coalesce(p_message, '')) = '' THEN
        RAISE EXCEPTION 'Say what''s wrong first.';
    END IF;
    INSERT INTO public.shared_syllabus_reports (syllabus_id, reported_by, message)
    VALUES (p_syllabus, me, left(btrim(p_message), 1000))
    ON CONFLICT (syllabus_id, reported_by) DO UPDATE SET message = EXCLUDED.message;
END;
$$;

-- The two report policies looked up the entry's uploaded_by themselves, which the person can no longer read, so
-- a sharer dismissing a report was refused. They ask my_library_entries() instead: same rule, same people.
DROP POLICY IF EXISTS "Reporters and uploaders can read reports" ON public.shared_syllabus_reports;
CREATE POLICY "Reporters and uploaders can read reports"
ON public.shared_syllabus_reports
FOR SELECT
TO authenticated
USING (
    (SELECT auth.uid()) = reported_by
    OR syllabus_id IN (SELECT public.my_library_entries())
);

DROP POLICY IF EXISTS "Reporters and uploaders can delete reports" ON public.shared_syllabus_reports;
CREATE POLICY "Reporters and uploaders can delete reports"
ON public.shared_syllabus_reports
FOR DELETE
TO authenticated
USING (
    (SELECT auth.uid()) = reported_by
    OR syllabus_id IN (SELECT public.my_library_entries())
);

REVOKE EXECUTE ON FUNCTION public.my_library_entries() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.library_reports(UUID[]) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.report_library_mistake(UUID, TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_library_entries() TO authenticated;
GRANT EXECUTE ON FUNCTION public.library_reports(UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_library_mistake(UUID, TEXT) TO authenticated;
