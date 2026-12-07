-- Stickers: turn a photo into a sticker and send it in a chat, or react with it, like Instagram.
-- Run after 20261216100000_planner.sql. Safe to run twice.
--
-- A sticker is a small picture (at most 512 by 512, under 1 MB) that the app makes in the browser from a photo:
-- cropped, cut to a shape or kept transparent, with a white die-cut edge. Nothing is sent to anyone else to make it.
--
-- Stored in the private "stickers" bucket under its own id, with no folder, so the file's name never says who made
-- it. The stickers table knows the maker (owner) for limits, removal and moderation, but the app can't read that
-- column: people see stickers, never who first made one, so a sticker saved and passed on doesn't carry its maker.
--
-- Who can see a sticker: its maker, anyone who saved it, and anyone who can read a message or a reaction that uses
-- it. That last part asks study_messages' own read policy (#137: an active member, and only messages after their
-- latest join), so who can see what is still decided in one place.
--
-- Saving: tapping someone's sticker in a chat and pressing Save adds it to your tray (sticker_saves). It stays the
-- same sticker: if its maker deletes their account, its file goes with them and saved copies show as unavailable.
--
-- Reporting: sticker_reports keeps who reported which sticker and why, for the moderation team. The reporter stops
-- seeing it straight away (sticker_hides). The team sets stickers.blocked_at to take it away from everyone.
--
-- Limits: 60 stickers in your tray at once, 20 new ones a day (Edmonton day), 150 saved. MAX_STICKERS and friends
-- in frontend/src/lib/stickers.ts say the same; change them together.

CREATE TABLE IF NOT EXISTS public.stickers (
    id UUID PRIMARY KEY,
    owner UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Taken out of the maker's tray. The sticker still shows where it was already sent.
    removed_at TIMESTAMPTZ,
    -- Taken away from everyone by the moderation team
    blocked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS stickers_owner_idx ON public.stickers (owner, created_at);

CREATE TABLE IF NOT EXISTS public.sticker_saves (
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    sticker_id UUID NOT NULL REFERENCES public.stickers (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, sticker_id)
);

CREATE TABLE IF NOT EXISTS public.sticker_hides (
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    sticker_id UUID NOT NULL REFERENCES public.stickers (id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, sticker_id)
);

CREATE TABLE IF NOT EXISTS public.sticker_reports (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sticker_id UUID NOT NULL REFERENCES public.stickers (id) ON DELETE CASCADE,
    reported_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (sticker_id, reported_by)
);

-- Where stickers are used. A message's sticker becomes NULL if its maker deletes their account; the message keeps
-- content_kind = 'sticker' (20261216120000_chat_cards.sql) and shows as "Sticker unavailable". A reaction with a
-- sticker that's gone counts as taken back.
ALTER TABLE public.study_messages
    ADD COLUMN IF NOT EXISTS sticker_id UUID REFERENCES public.stickers (id) ON DELETE SET NULL;
ALTER TABLE public.study_message_reactions
    ADD COLUMN IF NOT EXISTS sticker_id UUID REFERENCES public.stickers (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS study_messages_sticker_idx ON public.study_messages (sticker_id) WHERE sticker_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS study_message_reactions_sticker_idx
    ON public.study_message_reactions (sticker_id) WHERE sticker_id IS NOT NULL;

-- A reaction is an emoji or a sticker, never both
ALTER TABLE public.study_message_reactions DROP CONSTRAINT IF EXISTS study_message_reactions_one_kind;
ALTER TABLE public.study_message_reactions ADD CONSTRAINT study_message_reactions_one_kind
    CHECK (emoji IS NULL OR sticker_id IS NULL);

-- ---------------------------------------------------------------------------------------------------
-- Who can see a sticker
-- ---------------------------------------------------------------------------------------------------

-- Used by stickers' read policy. Runs as the caller (not SECURITY DEFINER), so the study_messages and reactions
-- lookups go through their own read policies.
CREATE OR REPLACE FUNCTION public.sticker_in_my_chats(p_sticker UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.study_messages m WHERE m.sticker_id = p_sticker)
        OR EXISTS (SELECT 1 FROM public.study_message_reactions r WHERE r.sticker_id = p_sticker);
$$;

-- Did I save this sticker. SECURITY DEFINER so stickers' policy doesn't look at sticker_saves' own policy, which
-- looks back at stickers (Postgres refuses that loop).
CREATE OR REPLACE FUNCTION public.sticker_saved_by_me(p_sticker UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.sticker_saves s WHERE s.sticker_id = p_sticker AND s.user_id = auth.uid());
$$;

-- Did I make this sticker (the app can't read owner itself)
CREATE OR REPLACE FUNCTION public.sticker_is_mine(p_sticker UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.stickers s WHERE s.id = p_sticker AND s.owner = auth.uid());
$$;

REVOKE EXECUTE ON FUNCTION public.sticker_saved_by_me(UUID), public.sticker_is_mine(UUID) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sticker_saved_by_me(UUID), public.sticker_is_mine(UUID) TO authenticated;

ALTER TABLE public.stickers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sticker_saves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sticker_hides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sticker_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "See stickers you made, saved or were sent" ON public.stickers;
CREATE POLICY "See stickers you made, saved or were sent"
ON public.stickers FOR SELECT TO authenticated
USING (
    blocked_at IS NULL
    AND (
        owner = (SELECT auth.uid())
        OR public.sticker_saved_by_me(id)
        OR public.sticker_in_my_chats(id)
    )
);

DROP POLICY IF EXISTS "Make your own stickers" ON public.stickers;
CREATE POLICY "Make your own stickers"
ON public.stickers FOR INSERT TO authenticated
WITH CHECK (owner = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Remove your own stickers from your tray" ON public.stickers;
CREATE POLICY "Remove your own stickers from your tray"
ON public.stickers FOR UPDATE TO authenticated
USING (owner = (SELECT auth.uid()))
WITH CHECK (owner = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Your own saved stickers" ON public.sticker_saves;
CREATE POLICY "Your own saved stickers"
ON public.sticker_saves FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

-- Only a sticker you can see (stickers' own policy answers), and not your own
DROP POLICY IF EXISTS "Save a sticker you can see" ON public.sticker_saves;
CREATE POLICY "Save a sticker you can see"
ON public.sticker_saves FOR INSERT TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.stickers s WHERE s.id = sticker_id)
    AND NOT public.sticker_is_mine(sticker_id)
);

DROP POLICY IF EXISTS "Unsave your own saved stickers" ON public.sticker_saves;
CREATE POLICY "Unsave your own saved stickers"
ON public.sticker_saves FOR DELETE TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Your own hidden stickers" ON public.sticker_hides;
CREATE POLICY "Your own hidden stickers"
ON public.sticker_hides FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

-- Nobody can read reports in the app, not even their own; the team reads them in the dashboard
REVOKE ALL ON public.stickers, public.sticker_saves, public.sticker_hides, public.sticker_reports FROM anon, authenticated;
-- Never owner: who made a sticker isn't shown to anyone
GRANT SELECT (id, created_at) ON public.stickers TO authenticated;
GRANT INSERT (id) ON public.stickers TO authenticated;
GRANT UPDATE (removed_at) ON public.stickers TO authenticated;
GRANT SELECT, DELETE ON public.sticker_saves TO authenticated;
GRANT INSERT (sticker_id) ON public.sticker_saves TO authenticated;
GRANT SELECT ON public.sticker_hides TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Limits, and the file has to be there first
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.stickers_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    NEW.created_at := now();
    NEW.removed_at := NULL;
    NEW.blocked_at := NULL;
    IF NOT EXISTS (
        SELECT 1 FROM storage.objects o
        WHERE o.bucket_id = 'stickers' AND o.name = NEW.id::text AND o.owner_id = NEW.owner::text
    ) THEN
        RAISE EXCEPTION 'That sticker''s picture was not found. Try making it again.';
    END IF;
    IF (SELECT count(*) FROM public.stickers s WHERE s.owner = NEW.owner AND s.removed_at IS NULL) >= 60 THEN
        RAISE EXCEPTION 'You have 60 stickers, the most at once. Remove one to make another.';
    END IF;
    IF (
        SELECT count(*) FROM public.stickers s
        WHERE s.owner = NEW.owner
          AND (s.created_at AT TIME ZONE 'America/Edmonton')::date = (now() AT TIME ZONE 'America/Edmonton')::date
    ) >= 20 THEN
        RAISE EXCEPTION 'That''s 20 new stickers today, the most in a day. Make more tomorrow.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stickers_before_insert ON public.stickers;
CREATE TRIGGER stickers_before_insert
BEFORE INSERT ON public.stickers
FOR EACH ROW EXECUTE FUNCTION public.stickers_before_insert();

CREATE OR REPLACE FUNCTION public.sticker_saves_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF (SELECT count(*) FROM public.sticker_saves s WHERE s.user_id = NEW.user_id) >= 150 THEN
        RAISE EXCEPTION 'You have 150 saved stickers, the most. Unsave one first.';
    END IF;
    NEW.created_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sticker_saves_before_insert ON public.sticker_saves;
CREATE TRIGGER sticker_saves_before_insert
BEFORE INSERT ON public.sticker_saves
FOR EACH ROW EXECUTE FUNCTION public.sticker_saves_before_insert();

REVOKE EXECUTE ON FUNCTION public.stickers_before_insert(), public.sticker_saves_before_insert() FROM public, anon, authenticated;

-- Can I send or react with this sticker: I made it (and haven't removed it) or saved it, and it isn't blocked or
-- hidden by me
CREATE OR REPLACE FUNCTION public.can_use_sticker(p_sticker UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.stickers s
        WHERE s.id = p_sticker
          AND s.blocked_at IS NULL
          AND ((s.owner = auth.uid() AND s.removed_at IS NULL)
               OR EXISTS (SELECT 1 FROM public.sticker_saves v WHERE v.sticker_id = s.id AND v.user_id = auth.uid()))
          AND NOT EXISTS (SELECT 1 FROM public.sticker_hides h WHERE h.sticker_id = s.id AND h.user_id = auth.uid())
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_use_sticker(UUID) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_use_sticker(UUID) TO authenticated;

-- My tray: stickers I made (newest first), then ones I saved. mine says which, so the tray can offer Remove or Unsave.
CREATE OR REPLACE FUNCTION public.my_sticker_tray()
RETURNS TABLE (id UUID, mine BOOLEAN, added_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT s.id, TRUE, s.created_at
    FROM public.stickers s
    WHERE s.owner = auth.uid() AND s.removed_at IS NULL AND s.blocked_at IS NULL
    UNION ALL
    SELECT s.id, FALSE, v.created_at
    FROM public.sticker_saves v
    JOIN public.stickers s ON s.id = v.sticker_id
    WHERE v.user_id = auth.uid() AND s.blocked_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.sticker_hides h WHERE h.sticker_id = s.id AND h.user_id = auth.uid())
    ORDER BY 3 DESC;
$$;

REVOKE EXECUTE ON FUNCTION public.my_sticker_tray() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_sticker_tray() TO authenticated;

-- Report a sticker someone sent or reacted with. It's hidden for me at once, saved or not.
CREATE OR REPLACE FUNCTION public.report_sticker(p_sticker UUID, p_reason TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    reason TEXT := btrim(coalesce(p_reason, ''));
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF reason = '' THEN
        RAISE EXCEPTION 'Say what''s wrong with it first.';
    END IF;
    -- Only a sticker I can actually see. Asked as me, so the read policies decide.
    IF NOT EXISTS (
        SELECT 1 FROM public.stickers s
        WHERE s.id = p_sticker
          AND (EXISTS (SELECT 1 FROM public.sticker_saves v WHERE v.sticker_id = s.id AND v.user_id = me)
               OR EXISTS (
                   SELECT 1 FROM public.study_messages m
                   WHERE m.sticker_id = s.id AND public.can_read_study_message(m.conversation_id, m.position)
               )
               OR EXISTS (
                   SELECT 1 FROM public.study_message_reactions r
                   JOIN public.study_messages m ON m.id = r.message_id
                   WHERE r.sticker_id = s.id AND public.can_read_study_message(m.conversation_id, m.position)
               ))
    ) THEN
        RAISE EXCEPTION 'That sticker was not found.';
    END IF;
    INSERT INTO public.sticker_reports (sticker_id, reported_by, reason)
    VALUES (p_sticker, me, left(reason, 1000))
    ON CONFLICT (sticker_id, reported_by) DO NOTHING;
    INSERT INTO public.sticker_hides (user_id, sticker_id) VALUES (me, p_sticker) ON CONFLICT DO NOTHING;
    DELETE FROM public.sticker_saves WHERE user_id = me AND sticker_id = p_sticker;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.report_sticker(UUID, TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.report_sticker(UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Storage: a private bucket, pictures only, up to 1 MB. Named by the sticker's id and nothing else.
-- ---------------------------------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('stickers', 'stickers', false, 1048576, ARRAY['image/webp', 'image/png'])
ON CONFLICT (id) DO UPDATE
SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Stickers: upload" ON storage.objects;
CREATE POLICY "Stickers: upload"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'stickers' AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

-- Your own upload (before its row exists), or a sticker the stickers table lets you see
DROP POLICY IF EXISTS "Stickers: read the ones you can see" ON storage.objects;
CREATE POLICY "Stickers: read the ones you can see"
ON storage.objects FOR SELECT TO authenticated
USING (
    bucket_id = 'stickers'
    AND (
        owner_id = (SELECT auth.uid())::text
        OR EXISTS (SELECT 1 FROM public.stickers s WHERE s.id::text = objects.name)
    )
);

-- Deleting your account deletes your sticker files first (components/DeleteAccount.tsx)
DROP POLICY IF EXISTS "Stickers: delete your own" ON storage.objects;
CREATE POLICY "Stickers: delete your own"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'stickers' AND owner_id = (SELECT auth.uid())::text);

CREATE OR REPLACE FUNCTION public.my_sticker_files()
RETURNS SETOF TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT name FROM storage.objects WHERE bucket_id = 'stickers' AND owner_id = (SELECT auth.uid())::text;
$$;

REVOKE EXECUTE ON FUNCTION public.my_sticker_files() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_sticker_files() TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Reacting with a sticker: same rules as an emoji reaction (study_message_chat_open, in the reactions table's own
-- policies), plus it has to be a sticker I can use. Changing my reaction to an emoji clears the sticker and back.
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.study_message_reactions_sticker()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.emoji IS NOT NULL THEN
        NEW.sticker_id := NULL;
    ELSIF NEW.sticker_id IS NOT NULL
          AND (TG_OP = 'INSERT' OR NEW.sticker_id IS DISTINCT FROM OLD.sticker_id)
          AND NOT public.can_use_sticker(NEW.sticker_id) THEN
        RAISE EXCEPTION 'You can only react with your own or saved stickers.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS study_message_reactions_sticker ON public.study_message_reactions;
CREATE TRIGGER study_message_reactions_sticker
BEFORE INSERT OR UPDATE ON public.study_message_reactions
FOR EACH ROW EXECUTE FUNCTION public.study_message_reactions_sticker();

REVOKE EXECUTE ON FUNCTION public.study_message_reactions_sticker() FROM public, anon, authenticated;

GRANT INSERT (sticker_id), UPDATE (sticker_id) ON public.study_message_reactions TO authenticated;
