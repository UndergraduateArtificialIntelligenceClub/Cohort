-- Rarity, limited-time drops and earned-only items in the shop, and display names. Run after
-- 20261217100000_app_fonts_floral.sql. Safe to run twice.
--
-- Shop (lib/shop.ts draws it; the names, looks and drop names are ITEMS there, same ids):
--   rarity       Common, Rare, Epic or Legendary, a label on the card. Doesn't change what an item does.
--   sold_from,   A limited-time drop: only for sale in this window (NULL = always). Whoever bought one keeps it after
--   sold_until   the drop ends; nobody else can get it.
--   earned_only  Never for sale: you get it by earning its badge (needs_badge). sync_rewards() hands it out.
-- Everything is still bought with coins people earn. Nothing is sold for money and there's nothing random to buy.
--
-- Display names: the name classmates see in chats, groups and on your invite link, in place of the first name from
-- Google. Saved in profiles and copied into the account's user metadata, so study_buddy_first_name(), which every
-- chat, group, invite page and push already gets names from, shows it without changing any of them. It's checked
-- again there, so a name set some other way (the account metadata is writable by its owner) still has to pass.

-- ---------------------------------------------------------------------------------------------------
-- Shop
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE public.shop_items ADD COLUMN IF NOT EXISTS rarity TEXT NOT NULL DEFAULT 'common';
ALTER TABLE public.shop_items ADD COLUMN IF NOT EXISTS sold_from TIMESTAMPTZ;
ALTER TABLE public.shop_items ADD COLUMN IF NOT EXISTS sold_until TIMESTAMPTZ;
ALTER TABLE public.shop_items ADD COLUMN IF NOT EXISTS earned_only BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.shop_items DROP CONSTRAINT IF EXISTS shop_items_rarity_check;
ALTER TABLE public.shop_items ADD CONSTRAINT shop_items_rarity_check
    CHECK (rarity IN ('common', 'rare', 'epic', 'legendary'));
ALTER TABLE public.shop_items DROP CONSTRAINT IF EXISTS shop_items_earned_check;
ALTER TABLE public.shop_items ADD CONSTRAINT shop_items_earned_check CHECK (NOT earned_only OR needs_badge IS NOT NULL);
ALTER TABLE public.shop_items DROP CONSTRAINT IF EXISTS shop_items_window_check;
ALTER TABLE public.shop_items ADD CONSTRAINT shop_items_window_check
    CHECK (sold_from IS NULL OR sold_until IS NULL OR sold_from < sold_until);

-- Rarity for the items already in the shop, by price, one step up when a badge unlocks it. New items below set
-- their own.
UPDATE public.shop_items SET rarity = CASE
    WHEN price >= 600 OR (needs_badge IS NOT NULL AND price >= 350) THEN 'legendary'
    WHEN price >= 350 OR (needs_badge IS NOT NULL AND price >= 200) THEN 'epic'
    WHEN price >= 200 OR needs_badge IS NOT NULL THEN 'rare'
    ELSE 'common'
END;

INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    -- Earned only: one for each of the hardest badges
    ('frame-laurel', 'frame', 0, 'on-time-100', 'legendary', NULL, NULL, true),
    ('name-holo', 'name_color', 0, 'trendsetter', 'legendary', NULL, NULL, true),
    ('title-streak-legend', 'title', 0, 'streak-25', 'epic', NULL, NULL, true),
    ('confetti-sparkles', 'confetti', 0, 'quests-10', 'epic', NULL, NULL, true),
    -- The Finals season drop, until the end of 2026 in Edmonton
    ('theme-snowfall', 'theme', 600, NULL, 'epic', NULL, '2027-01-01 00:00:00 America/Edmonton', false),
    ('frame-frost', 'frame', 300, NULL, 'rare', NULL, '2027-01-01 00:00:00 America/Edmonton', false),
    ('title-finals-szn', 'title', 200, NULL, 'rare', NULL, '2027-01-01 00:00:00 America/Edmonton', false),
    ('confetti-snow', 'confetti', 200, NULL, 'rare', NULL, '2027-01-01 00:00:00 America/Edmonton', false)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;

-- Same as in 20261216130000_coins_quests_badges.sql, plus the drop window and earned-only items
CREATE OR REPLACE FUNCTION public.buy_item(p_item TEXT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    item public.shop_items;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('cohort:rewards:' || me::text));
    SELECT * INTO item FROM public.shop_items WHERE id = p_item;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That item isn''t in the shop.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.owned_items WHERE user_id = me AND item_id = p_item) THEN
        RETURN public.coin_balance(me);
    END IF;
    IF item.earned_only THEN
        RAISE EXCEPTION 'This one can''t be bought. Earn its badge to get it.';
    END IF;
    IF item.sold_from IS NOT NULL AND now() < item.sold_from THEN
        RAISE EXCEPTION 'That drop isn''t out yet.';
    END IF;
    IF item.sold_until IS NOT NULL AND now() >= item.sold_until THEN
        RAISE EXCEPTION 'That drop has ended.';
    END IF;
    IF item.needs_badge IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.user_badges WHERE user_id = me AND badge = item.needs_badge) THEN
        RAISE EXCEPTION 'Earn its badge first.';
    END IF;
    IF public.coin_balance(me) < item.price THEN
        RAISE EXCEPTION 'Not enough coins yet.';
    END IF;
    INSERT INTO public.owned_items (user_id, item_id) VALUES (me, p_item);
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES (me, -item.price, 'purchase', p_item);
    RETURN public.coin_balance(me);
END;
$$;

-- Same as in 20261216130000_coins_quests_badges.sql, then hand out the earned-only items for every badge I have
-- (new ones, and ones earned before these items existed)
CREATE OR REPLACE FUNCTION public.sync_rewards()
RETURNS TABLE (badge TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    me UUID := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('cohort:rewards:' || me::text));
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES (me, 50, 'welcome', 'welcome')
    ON CONFLICT (user_id, reason, ref) DO NOTHING;

    RETURN QUERY
    WITH reached AS (
        SELECT p.badge FROM public.badge_progress(me) p WHERE p.progress >= p.goal
    ), added AS (
        INSERT INTO public.user_badges (user_id, badge)
        SELECT me, r.badge FROM reached r
        ON CONFLICT ON CONSTRAINT user_badges_pkey DO NOTHING
        RETURNING user_badges.badge
    ), paid AS (
        INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
        SELECT me, 50, 'badge', a.badge FROM added a
        ON CONFLICT (user_id, reason, ref) DO NOTHING
    )
    SELECT a.badge FROM added a;

    INSERT INTO public.owned_items (user_id, item_id)
    SELECT me, s.id
    FROM public.shop_items s
    JOIN public.user_badges b ON b.user_id = me AND b.badge = s.needs_badge
    WHERE s.earned_only
    ON CONFLICT ON CONSTRAINT owned_items_pkey DO NOTHING;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.buy_item(TEXT), public.sync_rewards() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.buy_item(TEXT), public.sync_rewards() TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Display names
-- ---------------------------------------------------------------------------------------------------

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS display_name_changed_at TIMESTAMPTZ;

-- Is this a name we'll show? 1 to 20 characters, starting with a letter, then letters, spaces, periods, hyphens
-- and apostrophes. Letters in any language; no digits, so no phone numbers, and no @ or slashes, so no emails,
-- handles or links (a way off the app, like the profile links turned down in #164). Not a name that looks like it's
-- from the team, and not one of the words below, as a word or squashed together ("f u c k"). The list is short on
-- purpose: people can still report a chat, and the team can add to it here. Same rule as nameProblem() in
-- frontend/src/lib/displayName.ts, which only exists to explain a refusal before saving.
CREATE OR REPLACE FUNCTION public.display_name_ok(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    WITH n AS (
        SELECT btrim(p_name) AS name, lower(btrim(p_name)) AS low,
               regexp_replace(lower(btrim(p_name)), '[^[:alpha:]]', '', 'g') AS squashed
    ), blocked (word) AS (
        VALUES ('fuck'), ('fucker'), ('fucking'), ('shit'), ('cunt'), ('bitch'), ('cock'), ('pussy'),
               ('whore'), ('slut'), ('rape'), ('rapist'), ('nazi'), ('hitler'), ('nigger'), ('nigga'), ('faggot'),
               ('fag'), ('retard'), ('retarded'), ('tranny'), ('chink'), ('spic'), ('kike'), ('paki'), ('dyke'),
               ('porn'), ('sex'), ('penis'), ('vagina'), ('cum'), ('anal'), ('kys'),
               -- Looks official
               ('cohort'), ('admin'), ('administrator'), ('moderator'), ('mod'), ('staff'), ('support'), ('uais'),
               ('official'), ('team'), ('system')
    )
    SELECT coalesce(
        char_length(n.name) BETWEEN 1 AND 20
        AND n.name ~ '^[[:alpha:]][[:alpha:] .''’-]*$'
        AND n.name !~ '  '
        AND NOT EXISTS (
            SELECT 1 FROM blocked b
            WHERE b.word = ANY (regexp_split_to_array(n.low, '[^[:alpha:]]+')) OR b.word = n.squashed
        ),
        false)
    FROM n;
$$;

-- First name to show a match, now the display name first when there is one. Google gives a full name; email
-- signups have none. Never falls back to the email, since a UAlberta email starts with the person's CCID.
-- (First defined in 20261119120000_study_buddy.sql.)
CREATE OR REPLACE FUNCTION public.study_buddy_first_name(meta JSONB)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN public.display_name_ok(meta ->> 'display_name') THEN btrim(meta ->> 'display_name')
        ELSE coalesce(
            nullif(left(split_part(btrim(coalesce(meta ->> 'full_name', meta ->> 'name', '')), ' ', 1), 30), ''),
            'Classmate'
        )
    END;
$$;

REVOKE EXECUTE ON FUNCTION public.study_buddy_first_name(JSONB) FROM public, anon, authenticated;

-- "Save" on the name field in Manage account. NULL or empty goes back to the first name from your account.
-- Returns the name classmates now see. A name can change once a week, so nobody can keep switching who they look
-- like in a chat, with 15 minutes after a change to fix a typo. Going back to your first name is always allowed.
CREATE OR REPLACE FUNCTION public.set_display_name(p_name TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    wanted TEXT := nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
    current_name TEXT;
    changed TIMESTAMPTZ;
    shown TEXT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF wanted IS NOT NULL AND NOT public.display_name_ok(wanted) THEN
        RAISE EXCEPTION 'That name can''t be used. Use up to 20 letters, with no numbers, links or emails.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('cohort:display-name:' || me::text));
    SELECT p.display_name, p.display_name_changed_at INTO current_name, changed
    FROM public.profiles p WHERE p.user_id = me;

    IF wanted IS NOT NULL AND wanted IS DISTINCT FROM current_name THEN
        IF changed IS NOT NULL AND changed > now() - interval '7 days' AND changed < now() - interval '15 minutes' THEN
            RAISE EXCEPTION 'You can change your name again on %.',
                to_char((changed + interval '7 days') AT TIME ZONE 'America/Edmonton', 'FMMonth FMDD');
        END IF;
        -- A typo fix inside the 15 minutes doesn't restart the week
        IF changed IS NULL OR changed <= now() - interval '7 days' THEN
            changed := now();
        END IF;
    END IF;

    INSERT INTO public.profiles (user_id, display_name, display_name_changed_at)
    VALUES (me, wanted, changed)
    ON CONFLICT (user_id) DO UPDATE
    SET display_name = EXCLUDED.display_name, display_name_changed_at = EXCLUDED.display_name_changed_at;

    UPDATE auth.users
    SET raw_user_meta_data = CASE
        WHEN wanted IS NULL THEN coalesce(raw_user_meta_data, '{}'::jsonb) - 'display_name'
        ELSE coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('display_name', wanted)
    END
    WHERE id = me
    RETURNING public.study_buddy_first_name(raw_user_meta_data) INTO shown;

    -- Pair chats keep a copy of each person's name from when they matched: bring those up to date
    UPDATE public.study_matches SET user_a_name = shown WHERE user_a = me AND user_a_name IS DISTINCT FROM shown;
    UPDATE public.study_matches SET user_b_name = shown WHERE user_b = me AND user_b_name IS DISTINCT FROM shown;
    RETURN shown;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.display_name_ok(TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.display_name_ok(TEXT) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.set_display_name(TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_display_name(TEXT) TO authenticated;
