-- Member numbers, the First 100 and First 500 badges, and a secret badge. Run after
-- 20261230140000_remove_mono_theme.sql. Safe to run twice.
--
-- Member numbers: everyone gets a number in the order they joined (#1, #2, ...), kept for good. It's handed out when
-- someone agrees to the Terms (accept_terms(), right after signing up), so an account that never got past email
-- confirmation doesn't take a number. Accounts that already agreed are numbered here by when they signed up
-- (auth.users.created_at). A deleted account's number is never given to someone else: the last number handed out is
-- kept in member_counter, which (unlike a sequence) also rolls back with a test run, so tests don't use up numbers.
-- Only you see your own number, on the First 100 / First 500 badge in the Locker. The welcome tour never says it.
--
-- Badges from the number: First 100 for #1 to #100, First 500 for #101 to #500 (so the first 100 don't get both).
-- Nobody else can earn them, so my_badges() only lists them to the people who have them.
--
-- The secret badge: shown to everyone as "???" with "?" for how to get it. It's earned by typing the secret code
-- into search (components/SearchPalette.tsx) and pressing Enter. The code is never in this repo, which is public:
-- the team sets it in the SQL Editor with
--     SELECT public.set_secret_code('the code');
-- and only a hash of it is kept. Until it's set, nobody can earn the badge. Wrong guesses are capped at 20 an
-- Edmonton day per person, so it can't be found by trying words. The badge comes with an earned-only frame
-- (frame-aura) that the shop never lists to anyone who doesn't own it (secret in ITEMS, frontend/src/lib/shop.ts).
--
-- These badges are worked out in special_badge_progress(), next to badge_progress(), and handed out by
-- sync_rewards() like the others (50 coins each, once). The keys match BADGES in frontend/src/lib/coins.ts.

BEGIN;

-- ---------------------------------------------------------------------------------------------------
-- 1. Member numbers
-- ---------------------------------------------------------------------------------------------------

-- The last number handed out. One row.
CREATE TABLE IF NOT EXISTS public.member_counter (
    only_one BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_one),
    last_number INT NOT NULL DEFAULT 0
);
INSERT INTO public.member_counter (only_one, last_number) VALUES (true, 0) ON CONFLICT (only_one) DO NOTHING;
ALTER TABLE public.member_counter ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_counter FROM PUBLIC, anon, authenticated;

-- The next number, for the account given. Locks the counter row, so two people agreeing at once get two numbers.
CREATE OR REPLACE FUNCTION public.give_member_number(p_user UUID, p_at TIMESTAMPTZ DEFAULT now())
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    next_number INT;
BEGIN
    UPDATE public.member_counter SET last_number = last_number + 1 RETURNING last_number INTO next_number;
    -- Already numbered (agreeing to a later Terms version): hand the number back
    IF EXISTS (SELECT 1 FROM public.member_numbers WHERE user_id = p_user) THEN
        UPDATE public.member_counter SET last_number = last_number - 1;
        RETURN;
    END IF;
    INSERT INTO public.member_numbers (user_id, number, numbered_at) VALUES (p_user, next_number, p_at);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.give_member_number(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.member_numbers (
    user_id UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    number INT NOT NULL UNIQUE CHECK (number > 0),
    numbered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.member_numbers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Your own member number" ON public.member_numbers;
CREATE POLICY "Your own member number" ON public.member_numbers FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));
REVOKE ALL ON public.member_numbers FROM anon, authenticated;
GRANT SELECT ON public.member_numbers TO authenticated;

-- Everyone who already agreed, in signup order. One at a time so the order is certain; a second run only numbers
-- people the trigger below somehow missed.
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT u.id, u.created_at
        FROM auth.users u
        WHERE EXISTS (SELECT 1 FROM public.terms_acceptances t WHERE t.user_id = u.id)
          AND NOT EXISTS (SELECT 1 FROM public.member_numbers m WHERE m.user_id = u.id)
        ORDER BY u.created_at, u.id
    LOOP
        PERFORM public.give_member_number(r.id, coalesce(r.created_at, now()));
    END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.number_new_member()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    -- Agreeing to a later Terms version adds another row; the number comes with the first one only
    IF NOT EXISTS (SELECT 1 FROM public.member_numbers WHERE user_id = NEW.user_id) THEN
        PERFORM public.give_member_number(NEW.user_id);
    END IF;
    RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.number_new_member() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS terms_acceptances_number_member ON public.terms_acceptances;
CREATE TRIGGER terms_acceptances_number_member
AFTER INSERT ON public.terms_acceptances
FOR EACH ROW EXECUTE FUNCTION public.number_new_member();

CREATE OR REPLACE FUNCTION public.my_member_number()
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT number FROM public.member_numbers WHERE user_id = auth.uid();
$$;

REVOKE EXECUTE ON FUNCTION public.my_member_number() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_member_number() TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 2. The secret code
-- ---------------------------------------------------------------------------------------------------

-- One row at most. Nobody but the database owner can read or set it.
CREATE TABLE IF NOT EXISTS public.secret_code (
    only_one BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_one),
    code_hash TEXT NOT NULL,
    set_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.secret_code ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secret_code FROM PUBLIC, anon, authenticated;

-- Who found it
CREATE TABLE IF NOT EXISTS public.secret_finds (
    user_id UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    found_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.secret_finds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secret_finds FROM PUBLIC, anon, authenticated;

-- Wrong guesses per person per Edmonton day
CREATE TABLE IF NOT EXISTS public.secret_guesses (
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    day DATE NOT NULL,
    wrong INT NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);
ALTER TABLE public.secret_guesses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secret_guesses FROM PUBLIC, anon, authenticated;

-- Case, spaces and punctuation don't matter: "Go Bears!" is "gobears"
CREATE OR REPLACE FUNCTION public.secret_code_hash(p_code TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT encode(sha256(convert_to('cohort-secret:' || regexp_replace(lower(coalesce(p_code, '')), '[^[:alnum:]]', '', 'g'),
                                    'UTF8')), 'hex');
$$;

-- For the team, in the SQL Editor. Changing the code doesn't take the badge from anyone who has it.
CREATE OR REPLACE FUNCTION public.set_secret_code(p_code TEXT)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF char_length(regexp_replace(lower(coalesce(p_code, '')), '[^[:alnum:]]', '', 'g')) < 4 THEN
        RAISE EXCEPTION 'Pick a code with at least 4 letters or digits.';
    END IF;
    INSERT INTO public.secret_code (only_one, code_hash) VALUES (true, public.secret_code_hash(p_code))
    ON CONFLICT (only_one) DO UPDATE SET code_hash = EXCLUDED.code_hash, set_at = now();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_secret_code(TEXT), public.secret_code_hash(TEXT) FROM PUBLIC, anon, authenticated;

-- Search's Enter. True when it's the code (or I already found it); the app then calls sync_rewards() to hand out the
-- badge. False for a wrong guess, and for every guess once I've had 20 wrong ones today.
CREATE OR REPLACE FUNCTION public.try_secret_code(p_code TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    today DATE := public.edmonton_day(now());
    used INT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.secret_finds WHERE user_id = me) THEN
        RETURN true;
    END IF;
    SELECT wrong INTO used FROM public.secret_guesses WHERE user_id = me AND day = today;
    IF coalesce(used, 0) >= 20 THEN
        RETURN false;
    END IF;
    IF EXISTS (SELECT 1 FROM public.secret_code WHERE code_hash = public.secret_code_hash(p_code)) THEN
        INSERT INTO public.secret_finds (user_id) VALUES (me) ON CONFLICT (user_id) DO NOTHING;
        RETURN true;
    END IF;
    INSERT INTO public.secret_guesses (user_id, day, wrong) VALUES (me, today, 1)
    ON CONFLICT (user_id, day) DO UPDATE SET wrong = public.secret_guesses.wrong + 1;
    RETURN false;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.try_secret_code(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.try_secret_code(TEXT) TO authenticated;

-- The frame the secret badge comes with. Earned only, Legendary.
INSERT INTO public.shop_items (id, kind, price, needs_badge, rarity, sold_from, sold_until, earned_only) VALUES
    ('frame-aura', 'frame', 0, 'secret', 'legendary', NULL, NULL, true)
ON CONFLICT (id) DO UPDATE SET
    kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge, rarity = EXCLUDED.rarity,
    sold_from = EXCLUDED.sold_from, sold_until = EXCLUDED.sold_until, earned_only = EXCLUDED.earned_only;

-- ---------------------------------------------------------------------------------------------------
-- 3. The badges
-- ---------------------------------------------------------------------------------------------------

-- Which founding badge a member number gets: First 100 for #1 to #100, First 500 for #101 to #500, none after
CREATE OR REPLACE FUNCTION public.founding_badge(p_number INT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE WHEN p_number BETWEEN 1 AND 100 THEN 'first-100'
                WHEN p_number BETWEEN 101 AND 500 THEN 'first-500' END;
$$;

-- Badges that aren't counted from what someone does in the app, in badge_progress()'s shape
CREATE OR REPLACE FUNCTION public.special_badge_progress(p_user UUID)
RETURNS TABLE (badge TEXT, goal INT, progress INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH me AS (
        SELECT (SELECT number FROM public.member_numbers WHERE user_id = p_user) AS number,
               EXISTS (SELECT 1 FROM public.secret_finds WHERE user_id = p_user) AS found
    )
    SELECT b.badge, 1, b.progress
    FROM me
    CROSS JOIN LATERAL (VALUES
        ('first-100', CASE WHEN public.founding_badge(me.number) = 'first-100' THEN 1 ELSE 0 END),
        ('first-500', CASE WHEN public.founding_badge(me.number) = 'first-500' THEN 1 ELSE 0 END),
        ('secret', CASE WHEN me.found THEN 1 ELSE 0 END)
    ) AS b (badge, progress);
$$;

REVOKE EXECUTE ON FUNCTION public.special_badge_progress(UUID) FROM PUBLIC, anon, authenticated;

-- Same as in 20261218100000_rarity_drops_display_names.sql, with the special badges too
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
        UNION ALL
        SELECT s.badge FROM public.special_badge_progress(me) s WHERE s.progress >= s.goal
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

REVOKE EXECUTE ON FUNCTION public.sync_rewards() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sync_rewards() TO authenticated;

-- Same as in 20261216130000_coins_quests_badges.sql, plus the special badges. First 100 and First 500 only show
-- to people who have them (or are about to, on the next sync), since nobody else can earn them; the secret badge
-- shows to everyone.
CREATE OR REPLACE FUNCTION public.my_badges()
RETURNS TABLE (badge TEXT, goal INT, progress INT, earned_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.badge, p.goal, p.progress, b.earned_at
    FROM (
        SELECT * FROM public.badge_progress(auth.uid())
        UNION ALL
        SELECT * FROM public.special_badge_progress(auth.uid())
    ) p
    LEFT JOIN public.user_badges b ON b.user_id = auth.uid() AND b.badge = p.badge
    WHERE p.badge NOT IN ('first-100', 'first-500') OR b.earned_at IS NOT NULL OR p.progress >= p.goal;
$$;

REVOKE EXECUTE ON FUNCTION public.my_badges() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_badges() TO authenticated;

COMMIT;
