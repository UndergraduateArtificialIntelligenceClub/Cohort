-- Profiles: a short "about you" bio, written on the Manage account page and shown in the study buddy profile
-- popup. Run after 20261130120000_library_one_per_prof.sql. Safe to run twice.
--
-- Who sees a bio: only people you have an active study buddy match with, through study_buddy_bio() below.
-- Not the course library, not anyone you've unmatched or blocked (both end the match), and not anyone else.
-- Users can only read their own row directly, and only change it through save_bio().
--
-- A bio is up to 200 words (MAX_BIO_WORDS in frontend/src/lib/profile.ts). The 2000-character cap is only a
-- backstop, so 200 "words" can't be one huge pasted block.
--
-- Reports: report_study_buddy() now also saves the reported person's bio, so the team sees the bio as it was
-- even if it's changed or deleted afterwards (a bio is something other students see, so it can be reported too).
--
-- Rows are deleted with the account (#85), like everything else about the person.

-- Words in a piece of text, split on any whitespace. Same rule as countWords() in frontend/src/lib/profile.ts.
CREATE OR REPLACE FUNCTION public.word_count(p_text TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN coalesce(p_text, '') !~ '\S' THEN 0
        ELSE array_length(regexp_split_to_array(regexp_replace(p_text, '^\s+|\s+$', '', 'g'), '\s+'), 1)
    END;
$$;

CREATE TABLE IF NOT EXISTS public.profiles (
    user_id UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    -- Empty means no bio
    bio TEXT NOT NULL DEFAULT '' CHECK (char_length(bio) <= 2000 AND public.word_count(bio) <= 200),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read their own profile" ON public.profiles;
CREATE POLICY "Users can read their own profile"
ON public.profiles
FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = user_id);

-- Read only for users: changes go through save_bio(), which checks the length and gives a readable error
REVOKE ALL ON public.profiles FROM anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;

-- "Save" on the Manage account page. Trims the bio and returns what was saved.
CREATE OR REPLACE FUNCTION public.save_bio(p_bio TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    clean TEXT := regexp_replace(coalesce(p_bio, ''), '^\s+|\s+$', '', 'g');
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF public.word_count(clean) > 200 THEN
        RAISE EXCEPTION 'Keep it to 200 words.';
    END IF;
    IF char_length(clean) > 2000 THEN
        RAISE EXCEPTION 'Keep it under 2000 characters.';
    END IF;

    INSERT INTO public.profiles (user_id, bio, updated_at)
    VALUES (me, clean, now())
    ON CONFLICT (user_id) DO UPDATE SET bio = EXCLUDED.bio, updated_at = now();
    RETURN clean;
END;
$$;

-- The other person's bio in one of my chats, for the profile popup. '' when they haven't written one.
-- null when the chat isn't mine or has ended (unmatched, blocked or reported).
CREATE OR REPLACE FUNCTION public.study_buddy_bio(p_match_id BIGINT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT coalesce(p.bio, '')
    FROM public.study_matches m
    LEFT JOIN public.profiles p
        ON p.user_id = CASE WHEN m.user_a = (SELECT auth.uid()) THEN m.user_b ELSE m.user_a END
    WHERE m.id = p_match_id
      AND m.ended_at IS NULL
      AND (SELECT auth.uid()) IN (m.user_a, m.user_b);
$$;

-- Reports keep a copy of the reported person's bio, like the copy of the chat
ALTER TABLE public.study_buddy_reports ADD COLUMN IF NOT EXISTS reported_bio TEXT;

-- Same as in 20261119120000_study_buddy.sql, plus reported_bio
CREATE OR REPLACE FUNCTION public.report_study_buddy(p_match_id BIGINT, p_reason TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    reason TEXT := btrim(coalesce(p_reason, ''));
    m public.study_matches;
    other UUID;
    other_name TEXT;
    chat JSONB;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF reason = '' THEN
        RAISE EXCEPTION 'Say what happened first.';
    END IF;
    IF char_length(reason) > 1000 THEN
        RAISE EXCEPTION 'Keep it under 1000 characters.';
    END IF;

    SELECT * INTO m FROM public.study_matches
    WHERE id = p_match_id AND me IN (user_a, user_b);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That chat was not found.';
    END IF;
    IF m.user_a = me THEN
        other := m.user_b;
        other_name := m.user_b_name;
    ELSE
        other := m.user_a;
        other_name := m.user_a_name;
    END IF;

    -- Oldest first, so it reads like the chat did
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'from', CASE WHEN recent.sender = me THEN 'reporter' ELSE 'reported' END,
               'body', recent.body,
               'at', recent.created_at
           ) ORDER BY recent.created_at), '[]'::jsonb)
    INTO chat
    FROM (
        SELECT sender, body, created_at FROM public.study_messages
        WHERE match_id = m.id
        ORDER BY created_at DESC
        LIMIT 100
    ) recent;

    INSERT INTO public.study_buddy_reports
        (match_id, course, reported_by, reporter_email, reported_user, reported_email, reported_name, reported_bio,
         reason, messages)
    VALUES (
        m.id, m.course, me, (SELECT email FROM auth.users WHERE id = me),
        other, (SELECT email FROM auth.users WHERE id = other), other_name,
        nullif((SELECT bio FROM public.profiles WHERE user_id = other), ''),
        reason, chat
    )
    ON CONFLICT (match_id, reported_by) DO UPDATE
    SET reason = EXCLUDED.reason, messages = EXCLUDED.messages, reported_bio = EXCLUDED.reported_bio,
        created_at = now(), reviewed_at = NULL, review_note = NULL;

    PERFORM public.block_study_buddy(m.id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_bio(TEXT) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.study_buddy_bio(BIGINT) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.report_study_buddy(BIGINT, TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_bio(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.study_buddy_bio(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_study_buddy(BIGINT, TEXT) TO authenticated;
