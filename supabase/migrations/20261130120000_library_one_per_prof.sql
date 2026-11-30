-- Course library (#66): one entry per course and prof, instead of one per uploader.
-- Students in the same prof's class get the same syllabus, so when three of them uploaded it the library
-- showed three copies of CMPUT 274 / Rob Hackman. Now the first person to share a course and prof owns the
-- entry, and anyone who uploads the same course and prof after them counts as a classmate using it.
--
-- What this does:
--   1. public.normalize_instructor(): the prof name rule used for matching ("Dr. Rob  Hackman" = "rob hackman").
--   2. Merges entries already in the library that share a course and prof (see the comments there).
--   3. A unique index on (course, prof), so two uploads at the same moment can't both get in.
--   4. public.share_syllabus(): what the Upload page calls to share, in place of a direct upsert.
-- Entries with no prof name can't be matched to anything, so those stay one per uploader, as before.
--
-- Run after 20261127120000_course_code_spacing.sql (it uses public.normalize_course). Safe to run twice.
-- Run it before deploying the frontend that calls share_syllabus: until it runs, sharing fails quietly
-- (the user's own deadlines still save) and nothing reaches the library.

-- Prof names as the parser read them, made comparable: lower case, no "Dr."/"Prof." titles, no dots,
-- single spaces. Null when nothing is left, so an entry with no real name never matches another.
-- Only used for matching; the library still shows the name as it was shared.
CREATE OR REPLACE FUNCTION public.normalize_instructor(p_instructor TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
    SELECT nullif(
        btrim(regexp_replace(
            regexp_replace(
                regexp_replace(lower(p_instructor), '\m(dr|prof|professor)\M\.?', '', 'g'),
                '\.', '', 'g'
            ),
            '\s+', ' ', 'g'
        )),
        ''
    );
$$;

-- Merge entries that already share a course and prof. For each group, keep the most used copy (the oldest
-- if that's a tie, so the first person who shared it keeps it). Everyone else who uploaded it, and everyone
-- who used one of their copies, counts as a classmate using the kept one. Mistake reports on the removed
-- copies go with them: they were about dates that are no longer shown.
DROP TABLE IF EXISTS pg_temp.library_merge;
CREATE TEMP TABLE library_merge AS
SELECT *
FROM (
    SELECT
        id AS dup_id,
        uploaded_by AS dup_uploader,
        first_value(id) OVER (
            PARTITION BY course, public.normalize_instructor(instructor)
            ORDER BY use_count DESC, created_at, id
        ) AS keep_id
    FROM public.shared_syllabi
    WHERE public.normalize_instructor(instructor) IS NOT NULL
) grouped
WHERE dup_id <> keep_id;

INSERT INTO public.shared_syllabus_uses (syllabus_id, user_id)
SELECT DISTINCT m.keep_id, users.user_id
FROM library_merge m
CROSS JOIN LATERAL (
    SELECT m.dup_uploader AS user_id
    UNION
    SELECT u.user_id FROM public.shared_syllabus_uses u WHERE u.syllabus_id = m.dup_id
) users
JOIN public.shared_syllabi kept ON kept.id = m.keep_id
-- Using your own entry doesn't count, same as use_shared_syllabus
WHERE users.user_id <> kept.uploaded_by
ON CONFLICT DO NOTHING;

DELETE FROM public.shared_syllabi WHERE id IN (SELECT dup_id FROM library_merge);

-- Recount "used by N" on the kept entries from the uses table, so nobody is counted twice
UPDATE public.shared_syllabi s
SET use_count = (
    SELECT count(*) FROM public.shared_syllabus_uses u
    WHERE u.syllabus_id = s.id AND u.user_id <> s.uploaded_by
)
WHERE s.id IN (SELECT keep_id FROM library_merge);

DROP TABLE library_merge;

-- One entry per course and prof. A null prof never equals another null here, so entries with no prof name
-- are still allowed side by side. The existing (course, uploaded_by) key still keeps each person to one
-- entry per course.
CREATE UNIQUE INDEX IF NOT EXISTS shared_syllabi_course_instructor_key
ON public.shared_syllabi (course, public.normalize_instructor(instructor));

-- Share one course's deadlines from the Upload page. Returns 'used' when someone else already shared this
-- course and prof (the caller counts as a classmate using that entry), or 'shared' when the caller's own
-- copy was saved.
-- SECURITY DEFINER because it looks for and counts a use on another person's entry.
-- Sharing a course again with a different prof replaces your earlier copy, as the old upsert did.
CREATE OR REPLACE FUNCTION public.share_syllabus(p_course TEXT, p_instructor TEXT, p_deadlines JSONB)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    v_course TEXT := public.normalize_course(p_course);
    v_instructor TEXT := nullif(left(btrim(p_instructor), 100), '');
    match UUID;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    -- Twice at most: if someone else shares the same course and prof between our check and our insert,
    -- the unique index refuses ours and the second round finds theirs.
    FOR attempt IN 1..2 LOOP
        SELECT id INTO match
        FROM public.shared_syllabi
        WHERE course = v_course
          AND public.normalize_instructor(instructor) = public.normalize_instructor(v_instructor)
          AND uploaded_by <> me;

        IF match IS NOT NULL THEN
            -- Your earlier copy of this course (another prof's section) would be out of date now
            DELETE FROM public.shared_syllabi WHERE course = v_course AND uploaded_by = me;
            PERFORM public.use_shared_syllabus(match);
            RETURN 'used';
        END IF;

        BEGIN
            -- The CHECKs on the table still apply here: normalized course, 1 to 200 deadlines, and so on
            INSERT INTO public.shared_syllabi (course, instructor, deadlines, uploaded_by)
            VALUES (v_course, v_instructor, p_deadlines, me)
            ON CONFLICT (course, uploaded_by) DO UPDATE
            SET instructor = EXCLUDED.instructor, deadlines = EXCLUDED.deadlines;
            RETURN 'shared';
        EXCEPTION WHEN unique_violation THEN
            NULL;
        END;
    END LOOP;

    RAISE EXCEPTION 'Couldn''t share %, try again.', v_course;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.share_syllabus(TEXT, TEXT, JSONB) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.share_syllabus(TEXT, TEXT, JSONB) TO authenticated;
