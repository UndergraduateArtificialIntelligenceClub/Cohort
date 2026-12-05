-- Profile pictures: your study buddies see a photo, an emoji or your first letter on a color you pick, in place
-- of the plain grey letter. Chosen on the Manage account page (frontend/src/components/AvatarPicker.tsx).
-- Run after 20261208144500_chat_previews.sql, since it replaces that file's report_study_buddy() (which keeps
-- each reported message's GIF and file) and adds the photo to it. Safe to run twice.
--
-- Who sees it: the same people who see your bio, only those you have an active study buddy match with, through
-- study_buddy_avatars() below. Users can read their own row directly and change it only through save_avatar().
--
-- Stored in profiles next to the bio, not in Supabase Storage: a photo is cut to a small square in the browser
-- (about 15 KB), so it fits in a column, and it's deleted with the account (#85) like the rest of the row
-- without a separate cleanup for files.
--
-- Which picture: a photo if there is one, else the emoji, else the letter. avatar_color (a position in PALETTE,
-- frontend/src/lib/courseColors.ts, like course_colors) colors the letter or the emoji's background; null is the
-- default grey. A photo and an emoji can't both be set.
--
-- Reports: report_study_buddy() now also keeps the reported person's photo, as it keeps their bio, so the team
-- sees what was shown even if it's changed afterwards. Reports of a group message don't: group members only see
-- the photo of someone they also have an active match with.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_emoji TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_color SMALLINT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_photo TEXT;

-- The 40 emoji the picker offers (AVATAR_EMOJIS in frontend/src/lib/avatar.ts; keep the two lists the same), and
-- nothing else, so the "emoji" can't be text or a hate symbol typed in through the API.
CREATE OR REPLACE FUNCTION public.is_avatar_emoji(p_emoji TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
    SELECT p_emoji = ANY (ARRAY[
        '😀', '😎', '🤓', '🥳', '😴', '🤠', '👻', '🤖',
        '🐶', '🐱', '🦊', '🐻', '🐼', '🐸', '🐧', '🦉',
        '🐢', '🐙', '🦄', '🐝', '🌻', '🌵', '🍄', '🌈',
        '🔥', '⚡', '🌙', '⭐', '☕', '🍕', '🍩', '🧋',
        '📚', '✏️', '🎧', '🎮', '🎨', '⚽', '🏀', '🚀'
    ]);
$$;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_avatar_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_avatar_check CHECK (
    NOT (avatar_photo IS NOT NULL AND avatar_emoji IS NOT NULL)
    -- Same 12 colors as course_colors
    AND (avatar_color IS NULL OR avatar_color BETWEEN 0 AND 11)
    -- Only one of the picker's emoji
    AND (avatar_emoji IS NULL OR public.is_avatar_emoji(avatar_emoji))
    -- Only a JPEG or WebP picture, as made by photoFromFile() in frontend/src/lib/avatar.ts. 200,000 characters
    -- is about 150 KB, ten times what the browser makes, so this is only a backstop.
    AND (avatar_photo IS NULL OR (
        char_length(avatar_photo) <= 200000
        AND avatar_photo ~ '^data:image/(jpeg|webp);base64,[A-Za-z0-9+/]+=*$'
    ))
);

-- Every change on the Manage account page. Replaces the whole picture, so the three columns always agree.
CREATE OR REPLACE FUNCTION public.save_avatar(p_emoji TEXT, p_color INTEGER, p_photo TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    emoji TEXT := nullif(btrim(coalesce(p_emoji, '')), '');
    photo TEXT := nullif(p_photo, '');
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF photo IS NOT NULL AND emoji IS NOT NULL THEN
        RAISE EXCEPTION 'Pick a photo or an emoji, not both.';
    END IF;
    IF p_color IS NOT NULL AND p_color NOT BETWEEN 0 AND 11 THEN
        RAISE EXCEPTION 'That color isn''t one of the choices.';
    END IF;
    IF emoji IS NOT NULL AND NOT public.is_avatar_emoji(emoji) THEN
        RAISE EXCEPTION 'Pick one emoji.';
    END IF;
    IF photo IS NOT NULL AND char_length(photo) > 200000 THEN
        RAISE EXCEPTION 'That photo is too big. Try another.';
    END IF;
    IF photo IS NOT NULL AND photo !~ '^data:image/(jpeg|webp);base64,[A-Za-z0-9+/]+=*$' THEN
        RAISE EXCEPTION 'That file isn''t a photo Cohort can use. Try a JPEG or PNG.';
    END IF;

    INSERT INTO public.profiles (user_id, avatar_emoji, avatar_color, avatar_photo, updated_at)
    VALUES (me, emoji, p_color, photo, now())
    ON CONFLICT (user_id) DO UPDATE
    SET avatar_emoji = EXCLUDED.avatar_emoji,
        avatar_color = EXCLUDED.avatar_color,
        avatar_photo = EXCLUDED.avatar_photo,
        updated_at = now();
END;
$$;

-- The other person's picture in each of my active chats, for the inbox, the chat and the profile popup.
-- Chats where they haven't picked one aren't returned (the page shows the grey letter).
CREATE OR REPLACE FUNCTION public.study_buddy_avatars()
RETURNS TABLE (match_id BIGINT, emoji TEXT, color SMALLINT, photo TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT m.id, p.avatar_emoji, p.avatar_color, p.avatar_photo
    FROM public.study_matches m
    JOIN public.profiles p
        ON p.user_id = CASE WHEN m.user_a = (SELECT auth.uid()) THEN m.user_b ELSE m.user_a END
    WHERE m.ended_at IS NULL
      AND (SELECT auth.uid()) IN (m.user_a, m.user_b)
      AND (p.avatar_emoji IS NOT NULL OR p.avatar_color IS NOT NULL OR p.avatar_photo IS NOT NULL);
$$;

-- Reports keep a copy of the reported person's photo, like the copy of their bio
ALTER TABLE public.study_buddy_reports ADD COLUMN IF NOT EXISTS reported_photo TEXT;

-- Same as the newest copy in 20261206130000_study_conversation_moderation.sql, plus reported_photo
CREATE OR REPLACE FUNCTION public.report_study_buddy(p_match_id BIGINT, p_reason TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    reason TEXT := btrim(coalesce(p_reason, ''));
    pair public.study_matches;
    conversation BIGINT;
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

    PERFORM public.lock_study_relationships();
    SELECT * INTO pair FROM public.study_matches
    WHERE id = p_match_id AND me IN (user_a, user_b);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That chat was not found.';
    END IF;

    SELECT id INTO conversation FROM public.conversations WHERE match_id = p_match_id FOR NO KEY UPDATE;
    IF pair.user_a = me THEN
        other := pair.user_b;
        other_name := pair.user_b_name;
    ELSE
        other := pair.user_a;
        other_name := pair.user_a_name;
    END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'from', CASE WHEN recent.sender = me THEN 'reporter' ELSE 'reported' END,
               'body', recent.body,
               'gif_id', recent.gif_id,
               'file_name', recent.file_name,
               'file_path', recent.file_path,
               'at', recent.created_at
           ) ORDER BY recent.position), '[]'::jsonb)
    INTO chat
    FROM (
        SELECT sender, body, gif_id, file_name, file_path, created_at, position FROM public.study_messages
        WHERE conversation_id = conversation
        ORDER BY position DESC
        LIMIT 100
    ) recent;

    INSERT INTO public.study_buddy_reports
        (match_id, conversation_id, course, reported_by, reporter_email, reported_user, reported_email,
         reported_name, reported_bio, reported_photo, reason, messages)
    VALUES (
        pair.id, conversation, pair.course, me, (SELECT email FROM auth.users WHERE id = me),
        other, (SELECT email FROM auth.users WHERE id = other), other_name,
        nullif((SELECT bio FROM public.profiles WHERE user_id = other), ''),
        (SELECT avatar_photo FROM public.profiles WHERE user_id = other),
        reason, chat
    )
    ON CONFLICT (match_id, reported_by) DO UPDATE
    SET conversation_id = EXCLUDED.conversation_id, reason = EXCLUDED.reason, messages = EXCLUDED.messages,
        reported_bio = EXCLUDED.reported_bio, reported_photo = EXCLUDED.reported_photo, created_at = now(),
        reviewed_at = NULL, review_note = NULL;

    PERFORM public.block_study_account(me, other);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_avatar(TEXT, INTEGER, TEXT) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.study_buddy_avatars() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.report_study_buddy(BIGINT, TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_avatar(TEXT, INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.study_buddy_avatars() TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_study_buddy(BIGINT, TEXT) TO authenticated;
