-- Profile links: an Instagram, a LinkedIn and a contact email, added on the Manage account page and shown in the
-- study buddy profile popup next to the bio. Run after 20261201120000_profiles_bio.sql. Safe to run twice.
--
-- Who sees them: the same people who see the bio, only someone you have an active study buddy match with, through
-- study_buddy_profile() below. Unmatching, blocking or reporting hides them again.
--
-- Handles are stored, never URLs, so a profile can only ever link to instagram.com or linkedin.com. The checks
-- below are the same as parseInstagram() and parseLinkedIn() in frontend/src/lib/profile.ts; change them together.
-- The email is only shown as text, never a link. It can be any address the person chooses, not the one they log in
-- with, which study buddy still never shows.
--
-- '' means not set, like the bio.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS instagram TEXT NOT NULL DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS linkedin TEXT NOT NULL DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS contact_email TEXT NOT NULL DEFAULT '';

-- Instagram usernames are up to 30 letters, digits, dots and underscores
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_instagram_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_instagram_check
    CHECK (instagram = '' OR instagram ~ '^[A-Za-z0-9._]{1,30}$');

-- The part after linkedin.com/in/. Custom ones are 3 to 100 letters, digits and hyphens; % lets through
-- percent-encoded names in other alphabets.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_linkedin_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_linkedin_check
    CHECK (linkedin = '' OR linkedin ~ '^[A-Za-z0-9_%-]{3,100}$');

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_contact_email_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_contact_email_check
    CHECK (contact_email = '' OR (char_length(contact_email) <= 254 AND contact_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'));

-- "Save" in "Links on your profile" on the Manage account page. Saves all three at once, leaves the bio alone,
-- and returns what was saved.
CREATE OR REPLACE FUNCTION public.save_links(p_instagram TEXT, p_linkedin TEXT, p_email TEXT)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    insta TEXT := regexp_replace(btrim(coalesce(p_instagram, '')), '^@', '');
    li TEXT := btrim(coalesce(p_linkedin, ''));
    mail TEXT := btrim(coalesce(p_email, ''));
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF insta <> '' AND insta !~ '^[A-Za-z0-9._]{1,30}$' THEN
        RAISE EXCEPTION 'That doesn''t look like an Instagram username.';
    END IF;
    IF li <> '' AND li !~ '^[A-Za-z0-9_%-]{3,100}$' THEN
        RAISE EXCEPTION 'That doesn''t look like a LinkedIn profile.';
    END IF;
    IF mail <> '' AND (char_length(mail) > 254 OR mail !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') THEN
        RAISE EXCEPTION 'That doesn''t look like an email address.';
    END IF;

    INSERT INTO public.profiles (user_id, instagram, linkedin, contact_email, updated_at)
    VALUES (me, insta, li, mail, now())
    ON CONFLICT (user_id) DO UPDATE
    SET instagram = EXCLUDED.instagram, linkedin = EXCLUDED.linkedin, contact_email = EXCLUDED.contact_email,
        updated_at = now();
    RETURN jsonb_build_object('instagram', insta, 'linkedin', li, 'email', mail);
END;
$$;

-- The other person's bio and links in one of my chats, for the profile popup. '' for each one they haven't set.
-- null when the chat isn't mine or has ended (unmatched, blocked or reported). Same rule as study_buddy_bio(),
-- which stays for frontends deployed before this migration.
CREATE OR REPLACE FUNCTION public.study_buddy_profile(p_match_id BIGINT)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'bio', coalesce(p.bio, ''),
        'instagram', coalesce(p.instagram, ''),
        'linkedin', coalesce(p.linkedin, ''),
        'email', coalesce(p.contact_email, '')
    )
    FROM public.study_matches m
    LEFT JOIN public.profiles p
        ON p.user_id = CASE WHEN m.user_a = (SELECT auth.uid()) THEN m.user_b ELSE m.user_a END
    WHERE m.id = p_match_id
      AND m.ended_at IS NULL
      AND (SELECT auth.uid()) IN (m.user_a, m.user_b);
$$;

REVOKE EXECUTE ON FUNCTION public.save_links(TEXT, TEXT, TEXT) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.study_buddy_profile(BIGINT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_links(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.study_buddy_profile(BIGINT) TO authenticated;
