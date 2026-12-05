-- The course library keeps the graded items a syllabus gives no date for (bug 44), so "Use" can ask about them
-- the same way an upload does: "Final exam (40%) has no date yet." Until now only the dated deadlines were shared,
-- so classmates who used an entry never heard about the final.
--
-- undated is a JSON list shaped like the UndatedItem type in frontend/src/types.ts:
-- { course, title, category, source_text, weight }. It's kept apart from deadlines on purpose. Everything that
-- works on library dates (last_deadline, library_items, the classmate date changes in deadline_links) reads only
-- deadlines, and an item with no date has nothing for them to compare. A date a student typed in for one of these
-- is their guess, not the syllabus's, so the frontend shares the item as still undated.
--
-- Run before deploying the frontend that reads it: that frontend asks for this column, and its library search
-- fails until it exists. The older frontend keeps working after this runs (p_undated has a default).
-- Safe to run twice.

ALTER TABLE public.shared_syllabi ADD COLUMN IF NOT EXISTS undated JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Same kind of limits as deadlines: a list, not too long, not too big
ALTER TABLE public.shared_syllabi DROP CONSTRAINT IF EXISTS shared_syllabi_undated_check;
ALTER TABLE public.shared_syllabi ADD CONSTRAINT shared_syllabi_undated_check CHECK (
    jsonb_typeof(undated) = 'array'
    AND jsonb_array_length(undated) <= 100
    AND pg_column_size(undated) <= 200000
);

-- Readable like the other library columns (20261204110000_library_privacy.sql grants them one by one).
-- Written only through share_syllabus below.
GRANT SELECT (undated) ON public.shared_syllabi TO authenticated;

-- Same as in 20261204100000_review_fixes.sql, plus p_undated, which replaces the entry's undated items along
-- with its deadlines. The three-argument version is dropped so the API has one share_syllabus to call.
DROP FUNCTION IF EXISTS public.share_syllabus(TEXT, TEXT, JSONB);

CREATE OR REPLACE FUNCTION public.share_syllabus(
    p_course TEXT,
    p_instructor TEXT,
    p_deadlines JSONB,
    p_undated JSONB DEFAULT '[]'::jsonb
)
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
    today DATE := (now() AT TIME ZONE 'America/Edmonton')::date;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;

    -- An entry whose last date has passed is last term's (or an old syllabus). The library doesn't list it, so
    -- it must not go on owning this course and prof: this term's first upload would be counted as "using" an
    -- entry nobody can see, and the course would be missing from the library all term. Removed, not updated, so
    -- last term's classmates (and their date-change links) don't carry over to a new class.
    DELETE FROM public.shared_syllabi s
    WHERE s.course = v_course AND s.last_deadline < today
      AND (s.uploaded_by = me
           OR public.normalize_instructor(s.instructor) = public.normalize_instructor(v_instructor));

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
            INSERT INTO public.shared_syllabi (course, instructor, deadlines, undated, uploaded_by)
            VALUES (v_course, v_instructor, p_deadlines, coalesce(p_undated, '[]'::jsonb), me)
            ON CONFLICT (course, uploaded_by) DO UPDATE
            SET instructor = EXCLUDED.instructor, deadlines = EXCLUDED.deadlines, undated = EXCLUDED.undated;
            RETURN 'shared';
        EXCEPTION WHEN unique_violation THEN
            NULL;
        END;
    END LOOP;

    RAISE EXCEPTION 'Couldn''t share %, try again.', v_course;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.share_syllabus(TEXT, TEXT, JSONB, JSONB) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.share_syllabus(TEXT, TEXT, JSONB, JSONB) TO authenticated;
