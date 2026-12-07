-- Coins, weekly quests, badges and the shop. Run after 20261216120000_chat_cards.sql. Safe to run twice.
--
-- The idea: using Cohort well earns coins, and coins buy looks (app themes, avatar frames, name colors, titles,
-- name fonts, tick confetti). Nothing in the shop changes how the app works or who you match with, and coins
-- can't be bought with money.
--
-- Every coin is worked out here, never by the app: the app can read its own coin_ledger rows and nothing else
-- writes to it but these functions. Each award has a reason and a ref, unique per person, so nothing pays twice.
--
-- What pays (change the numbers here and in COIN_RULES in frontend/src/lib/coins.ts together):
-- - A school deadline ticked on time (public.on_time(), the streak's rule): 10, or 25 for a midterm or final,
--   +5 when it's ticked 3 or more days early. Only deadlines saved at least the day before they're due, so adding
--   something and ticking it straight away pays nothing, and at most 12 a day. Personal items never pay.
--   Unticking takes it back.
-- - Reaching a streak of 5, 10, 25, 50 or 100 (public.streaks_for()): 25 / 50 / 100 / 200 / 400, once a term each.
-- - Finishing the whole Today list in the planner (3 things or more): 15, once a day.
-- - Each weekly quest: what it says (my_quests()). Each badge: 50, once. Opening the shop the first time: 50.
--
-- Badges are earned once and kept (user_badges). Up to 3 can be pinned to show on your profile.
-- Who sees your looks: the frame, name color, title, name font and pinned badges show to the people you share an
-- active chat with (conversation_flair()), the same people who see your name there. Theme and confetti are only
-- yours. Never your coins, the rest of your badges, or anything about your deadlines.

-- ---------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.coin_ledger (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    amount INT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('deadline', 'streak', 'planner', 'quest', 'badge', 'welcome', 'purchase')),
    ref TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, reason, ref)
);

CREATE INDEX IF NOT EXISTS coin_ledger_user_idx ON public.coin_ledger (user_id, created_at DESC);

-- The shop's items. Names, colors and pictures live in the app (ITEMS in frontend/src/lib/shop.ts, same ids);
-- this only knows what each costs and which badge, if any, unlocks buying it.
CREATE TABLE IF NOT EXISTS public.shop_items (
    id TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{1,40}$'),
    kind TEXT NOT NULL CHECK (kind IN ('theme', 'frame', 'name_color', 'title', 'font', 'confetti')),
    price INT NOT NULL CHECK (price >= 0),
    needs_badge TEXT
);

CREATE TABLE IF NOT EXISTS public.owned_items (
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES public.shop_items (id) ON DELETE CASCADE,
    bought_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);

-- What each person is wearing. NULL is the default look.
CREATE TABLE IF NOT EXISTS public.equipped_items (
    user_id UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    theme TEXT REFERENCES public.shop_items (id) ON DELETE SET NULL,
    frame TEXT REFERENCES public.shop_items (id) ON DELETE SET NULL,
    name_color TEXT REFERENCES public.shop_items (id) ON DELETE SET NULL,
    title TEXT REFERENCES public.shop_items (id) ON DELETE SET NULL,
    font TEXT REFERENCES public.shop_items (id) ON DELETE SET NULL,
    confetti TEXT REFERENCES public.shop_items (id) ON DELETE SET NULL,
    pinned_badges TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(pinned_badges) <= 3),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_badges (
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    badge TEXT NOT NULL,
    earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, badge)
);

ALTER TABLE public.coin_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owned_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipped_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_badges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Your own coins" ON public.coin_ledger;
CREATE POLICY "Your own coins" ON public.coin_ledger FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Anyone logged in can see the shop" ON public.shop_items;
CREATE POLICY "Anyone logged in can see the shop" ON public.shop_items FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Your own items" ON public.owned_items;
CREATE POLICY "Your own items" ON public.owned_items FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Your own look" ON public.equipped_items;
CREATE POLICY "Your own look" ON public.equipped_items FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Your own badges" ON public.user_badges;
CREATE POLICY "Your own badges" ON public.user_badges FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

-- Read only. Every change goes through the functions below.
REVOKE ALL ON public.coin_ledger, public.shop_items, public.owned_items, public.equipped_items, public.user_badges
    FROM anon, authenticated;
GRANT SELECT ON public.coin_ledger, public.shop_items, public.owned_items, public.equipped_items, public.user_badges
    TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- The shop's items. Same ids as ITEMS in frontend/src/lib/shop.ts.
-- ---------------------------------------------------------------------------------------------------

INSERT INTO public.shop_items (id, kind, price, needs_badge) VALUES
    -- App themes: only you see them
    ('theme-matcha', 'theme', 250, NULL),
    ('theme-ocean', 'theme', 250, NULL),
    ('theme-sakura', 'theme', 250, NULL),
    ('theme-lavender', 'theme', 300, NULL),
    ('theme-sunset', 'theme', 350, NULL),
    ('theme-mono', 'theme', 400, NULL),
    ('theme-gold', 'theme', 600, 'on-time-50'),
    -- Avatar frames
    ('frame-ring', 'frame', 120, NULL),
    ('frame-dashed', 'frame', 150, NULL),
    ('frame-double', 'frame', 200, NULL),
    ('frame-glow', 'frame', 300, NULL),
    ('frame-gold', 'frame', 400, NULL),
    ('frame-flame', 'frame', 350, 'streak-10'),
    ('frame-rainbow', 'frame', 600, NULL),
    ('frame-orbit', 'frame', 800, NULL),
    -- Name colors
    ('name-coral', 'name_color', 100, NULL),
    ('name-ocean', 'name_color', 100, NULL),
    ('name-violet', 'name_color', 100, NULL),
    ('name-gold', 'name_color', 150, NULL),
    ('name-mint', 'name_color', 100, NULL),
    ('name-aurora', 'name_color', 450, NULL),
    -- Titles under your name
    ('title-locked-in', 'title', 100, NULL),
    ('title-night-owl', 'title', 100, NULL),
    ('title-main-character', 'title', 150, NULL),
    ('title-certified-cooked', 'title', 150, NULL),
    ('title-syllabus-whisperer', 'title', 200, NULL),
    ('title-group-chat-mvp', 'title', 200, 'classmates-3'),
    ('title-pro-procrastinator', 'title', 120, NULL),
    ('title-early-bird', 'title', 250, 'early-10'),
    ('title-deadline-slayer', 'title', 300, 'on-time-50'),
    ('title-sticker-artist', 'title', 250, 'sticker-5'),
    ('title-unstoppable', 'title', 500, 'on-time-100'),
    -- The font your name and title show in
    ('font-serif', 'font', 200, NULL),
    ('font-grotesk', 'font', 200, NULL),
    ('font-mono', 'font', 200, NULL),
    ('font-hand', 'font', 250, NULL),
    ('font-display', 'font', 300, NULL),
    ('font-pixel', 'font', 350, NULL),
    -- What flies when a big tick lands
    ('confetti-hearts', 'confetti', 150, NULL),
    ('confetti-stars', 'confetti', 150, NULL),
    ('confetti-petals', 'confetti', 200, NULL),
    ('confetti-coins', 'confetti', 250, NULL),
    ('confetti-fire', 'confetti', 300, 'streak-10')
ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, price = EXCLUDED.price, needs_badge = EXCLUDED.needs_badge;

-- ---------------------------------------------------------------------------------------------------
-- Small helpers
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.edmonton_day(p_at TIMESTAMPTZ)
RETURNS DATE
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT (p_at AT TIME ZONE 'America/Edmonton')::date;
$$;

CREATE OR REPLACE FUNCTION public.coin_balance(p_user UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT coalesce(sum(amount), 0)::int FROM public.coin_ledger WHERE user_id = p_user;
$$;

REVOKE EXECUTE ON FUNCTION public.coin_balance(UUID) FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Ticking deadlines
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.deadlines_award_coins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    today DATE := public.edmonton_day(now());
    amount INT;
    streak INT;
    milestone INT;
BEGIN
    -- Unticked: the coins for it go back
    IF OLD.done AND NOT NEW.done THEN
        DELETE FROM public.coin_ledger WHERE user_id = NEW.user_id AND reason = 'deadline' AND ref = NEW.id::text;
        RETURN NEW;
    END IF;
    IF NOT (NEW.done AND NOT OLD.done) OR NEW.personal THEN
        RETURN NEW;
    END IF;
    -- On time, and saved at least the day before it was due
    IF NOT public.on_time(NEW.done, NEW.done_at, NEW.date, NEW.category, NEW.title, NEW.time)
       OR public.edmonton_day(NEW.created_at) >= NEW.date THEN
        RETURN NEW;
    END IF;
    IF (
        SELECT count(*) FROM public.coin_ledger
        WHERE user_id = NEW.user_id AND reason = 'deadline' AND public.edmonton_day(created_at) = today
    ) >= 12 THEN
        RETURN NEW;
    END IF;

    amount := CASE WHEN NEW.category IN ('midterm', 'final') THEN 25 ELSE 10 END
            + CASE WHEN public.edmonton_day(coalesce(NEW.done_at, now())) <= NEW.date - 3 THEN 5 ELSE 0 END;
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
    VALUES (NEW.user_id, amount, 'deadline', NEW.id::text)
    ON CONFLICT (user_id, reason, ref) DO NOTHING;

    -- Streak milestones, once a term each
    SELECT s.streak INTO streak FROM public.streaks_for(ARRAY[NEW.user_id]) s;
    FOREACH milestone IN ARRAY ARRAY[5, 10, 25, 50, 100] LOOP
        IF streak >= milestone THEN
            INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
            SELECT NEW.user_id,
                   CASE milestone WHEN 5 THEN 25 WHEN 10 THEN 50 WHEN 25 THEN 100 WHEN 50 THEN 200 ELSE 400 END,
                   'streak', t.key || ':' || milestone
            FROM public.term_of(today) t
            ON CONFLICT (user_id, reason, ref) DO NOTHING;
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deadlines_award_coins ON public.deadlines;
CREATE TRIGGER deadlines_award_coins
AFTER UPDATE OF done ON public.deadlines
FOR EACH ROW EXECUTE FUNCTION public.deadlines_award_coins();

REVOKE EXECUTE ON FUNCTION public.deadlines_award_coins() FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Finishing the whole Today list
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.todos_award_coins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    today DATE := public.edmonton_day(now());
BEGIN
    IF NEW.list <> 'today' OR NEW.done_at IS NULL OR OLD.done_at IS NOT NULL THEN
        RETURN NEW;
    END IF;
    -- Everything on today's list: still open, or ticked today. At least 3, all ticked.
    IF (
        SELECT count(*) >= 3 AND bool_and(t.done_at IS NOT NULL)
        FROM public.todos t
        WHERE t.user_id = NEW.user_id AND t.list = 'today'
          AND (t.done_at IS NULL OR public.edmonton_day(t.done_at) = today)
    ) THEN
        INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
        VALUES (NEW.user_id, 15, 'planner', today::text)
        ON CONFLICT (user_id, reason, ref) DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS todos_award_coins ON public.todos;
CREATE TRIGGER todos_award_coins
AFTER UPDATE OF done_at ON public.todos
FOR EACH ROW EXECUTE FUNCTION public.todos_award_coins();

REVOKE EXECUTE ON FUNCTION public.todos_award_coins() FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Weekly quests. Three a week (Monday to Sunday, Edmonton): one about school, one about planning, one about
-- classmates, picked the same for everyone. Progress is counted from what people actually did, so there's
-- nothing to fake. Same keys and words as QUESTS in frontend/src/lib/coins.ts.
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.quest_pool()
RETURNS TABLE (key TEXT, kind TEXT, goal INT, reward INT)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    VALUES
        ('on-time-3', 'school', 3, 40),
        ('on-time-5', 'school', 5, 70),
        ('early-1', 'school', 1, 40),
        ('exam-prep', 'school', 1, 50),
        ('plan-3-days', 'plan', 3, 30),
        ('clear-plan', 'plan', 1, 35),
        ('plan-5-things', 'plan', 5, 30),
        ('send-stickers', 'social', 3, 25),
        ('make-sticker', 'social', 1, 30),
        ('share-deadline', 'social', 1, 25),
        ('plan-session', 'social', 1, 45),
        ('join-session', 'social', 1, 35);
$$;

CREATE OR REPLACE FUNCTION public.week_quests(p_week DATE)
RETURNS TABLE (key TEXT, kind TEXT, goal INT, reward INT)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT DISTINCT ON (q.kind) q.key, q.kind, q.goal, q.reward
    FROM public.quest_pool() q
    ORDER BY q.kind, md5(q.key || p_week::text);
$$;

-- How far someone is on one quest this week
CREATE OR REPLACE FUNCTION public.quest_progress(p_user UUID, p_key TEXT, p_week DATE)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE p_key
        WHEN 'on-time-3' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.done_at) BETWEEN p_week AND p_week + 6
              AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time))
        WHEN 'on-time-5' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.done_at) BETWEEN p_week AND p_week + 6
              AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time))
        WHEN 'early-1' THEN (
            SELECT count(*) FROM public.deadlines d
            WHERE d.user_id = p_user AND NOT d.personal AND d.done AND d.done_at IS NOT NULL
              AND public.edmonton_day(d.done_at) BETWEEN p_week AND p_week + 6
              AND public.edmonton_day(d.done_at) <= d.date - 3)
        WHEN 'exam-prep' THEN (
            -- A "Work on" for a midterm or final on the planner this week
            SELECT count(*) FROM public.todos t
            JOIN public.deadlines d ON d.id = t.deadline_id
            WHERE t.user_id = p_user AND d.category IN ('midterm', 'final')
              AND public.edmonton_day(t.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'plan-3-days' THEN (
            SELECT count(DISTINCT public.edmonton_day(t.created_at)) FROM public.todos t
            WHERE t.user_id = p_user AND t.list = 'today'
              AND public.edmonton_day(t.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'clear-plan' THEN (
            SELECT count(*) FROM public.coin_ledger c
            WHERE c.user_id = p_user AND c.reason = 'planner'
              AND c.ref::date BETWEEN p_week AND p_week + 6)
        WHEN 'plan-5-things' THEN (
            SELECT count(*) FROM public.todos t
            WHERE t.user_id = p_user AND t.done_at IS NOT NULL
              AND public.edmonton_day(t.done_at) BETWEEN p_week AND p_week + 6)
        WHEN 'send-stickers' THEN (
            SELECT count(*) FROM public.study_messages m
            WHERE m.sender = p_user AND m.content_kind = 'sticker'
              AND public.edmonton_day(m.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'make-sticker' THEN (
            SELECT count(*) FROM public.stickers s
            WHERE s.owner = p_user AND public.edmonton_day(s.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'share-deadline' THEN (
            SELECT count(*) FROM public.study_messages m
            WHERE m.sender = p_user AND m.content_kind = 'deadline'
              AND public.edmonton_day(m.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'plan-session' THEN (
            SELECT count(*) FROM public.study_sessions s
            WHERE s.created_by = p_user AND public.edmonton_day(s.created_at) BETWEEN p_week AND p_week + 6)
        WHEN 'join-session' THEN (
            SELECT count(*) FROM public.study_session_rsvps r
            JOIN public.study_sessions s ON s.id = r.session_id
            WHERE r.user_id = p_user AND r.going AND s.created_by IS DISTINCT FROM p_user
              AND public.edmonton_day(r.updated_at) BETWEEN p_week AND p_week + 6)
        ELSE 0
    END::int;
$$;

REVOKE EXECUTE ON FUNCTION public.quest_progress(UUID, TEXT, DATE) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_quests()
RETURNS TABLE (key TEXT, kind TEXT, goal INT, reward INT, progress INT, claimed BOOLEAN, week_start DATE)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH week AS (SELECT date_trunc('week', public.edmonton_day(now()))::date AS start)
    SELECT q.key, q.kind, q.goal, q.reward,
           least(public.quest_progress(auth.uid(), q.key, week.start), q.goal),
           EXISTS (
               SELECT 1 FROM public.coin_ledger c
               WHERE c.user_id = auth.uid() AND c.reason = 'quest' AND c.ref = week.start::text || ':' || q.key
           ),
           week.start
    FROM week, public.week_quests(week.start) q
    ORDER BY CASE q.kind WHEN 'school' THEN 0 WHEN 'plan' THEN 1 ELSE 2 END;
$$;

CREATE OR REPLACE FUNCTION public.claim_quest(p_key TEXT)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    quest RECORD;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    SELECT * INTO quest FROM public.my_quests() q WHERE q.key = p_key;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That quest isn''t on this week.';
    END IF;
    IF quest.progress < quest.goal THEN
        RAISE EXCEPTION 'Not done yet.';
    END IF;
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
    VALUES (me, quest.reward, 'quest', quest.week_start::text || ':' || p_key)
    ON CONFLICT (user_id, reason, ref) DO NOTHING;
    RETURN public.coin_balance(me);
END;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Badges. Same keys and words as BADGES in frontend/src/lib/coins.ts. Never about a course, since they show to
-- friends who don't share one.
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.badge_progress(p_user UUID)
RETURNS TABLE (badge TEXT, goal INT, progress INT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH on_time AS (
        SELECT count(*) AS n FROM public.deadlines d
        WHERE d.user_id = p_user AND NOT d.personal
          AND public.on_time(d.done, d.done_at, d.date, d.category, d.title, d.time)
    ), counts AS (
        SELECT
            (SELECT count(*) FROM public.deadlines d WHERE d.user_id = p_user AND NOT d.personal) AS school,
            (SELECT n FROM on_time) AS on_time,
            (SELECT s.streak FROM public.streaks_for(ARRAY[p_user]) s) AS streak,
            (SELECT count(*) FROM public.deadlines d
             WHERE d.user_id = p_user AND NOT d.personal AND d.done AND d.done_at IS NOT NULL
               AND public.edmonton_day(d.done_at) <= d.date - 3) AS early,
            (SELECT count(*) FROM public.deadlines d
             WHERE d.user_id = p_user AND d.done AND d.category IN ('midterm', 'final')) AS exams,
            (SELECT count(*) FROM public.coin_ledger c WHERE c.user_id = p_user AND c.reason = 'planner') AS planned,
            (SELECT count(*) FROM public.coin_ledger c WHERE c.user_id = p_user AND c.reason = 'quest') AS quests,
            -- Different people I've had a real chat with: both of us sent something in a pair chat
            (SELECT count(DISTINCT CASE WHEN m.user_a = p_user THEN m.user_b ELSE m.user_a END)
             FROM public.study_matches m
             JOIN public.conversations c ON c.match_id = m.id
             WHERE p_user IN (m.user_a, m.user_b)
               AND EXISTS (SELECT 1 FROM public.study_messages x WHERE x.conversation_id = c.id AND x.sender = m.user_a)
               AND EXISTS (SELECT 1 FROM public.study_messages x WHERE x.conversation_id = c.id AND x.sender = m.user_b)
            ) AS classmates,
            (SELECT count(*) FROM public.study_sessions s
             WHERE s.created_by = p_user AND s.cancelled_at IS NULL
               AND (SELECT count(*) FROM public.study_session_rsvps r WHERE r.session_id = s.id AND r.going) >= 2
            ) AS hosted,
            (SELECT count(*) FROM public.stickers s WHERE s.owner = p_user) AS stickers,
            (SELECT count(*) FROM public.sticker_saves v JOIN public.stickers s ON s.id = v.sticker_id
             WHERE s.owner = p_user AND v.user_id <> p_user) AS saved_by_others,
            (SELECT count(*) FROM public.owned_items o WHERE o.user_id = p_user) AS owned
    )
    SELECT b.badge, b.goal, least(b.progress, b.goal)::int
    FROM counts c
    CROSS JOIN LATERAL (VALUES
        ('first-course', 1, c.school),
        ('on-time-10', 10, c.on_time),
        ('on-time-50', 50, c.on_time),
        ('on-time-100', 100, c.on_time),
        ('streak-10', 10, c.streak),
        ('streak-25', 25, c.streak),
        ('early-10', 10, c.early),
        ('exams-5', 5, c.exams),
        ('planner-7', 7, c.planned),
        ('quests-10', 10, c.quests),
        ('classmates-3', 3, c.classmates),
        ('classmates-10', 10, c.classmates),
        ('host-3', 3, c.hosted),
        ('sticker-5', 5, c.stickers),
        ('trendsetter', 5, c.saved_by_others),
        ('collector', 5, c.owned)
    ) AS b (badge, goal, progress);
$$;

REVOKE EXECUTE ON FUNCTION public.badge_progress(UUID) FROM public, anon, authenticated;

-- Check for newly earned badges (and the first-visit coins), pay for them, and say which are new so the app can
-- celebrate. The app calls this when the Rewards page opens and after a tick.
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
END;
$$;

-- Every badge with how far along I am, for the Rewards page
CREATE OR REPLACE FUNCTION public.my_badges()
RETURNS TABLE (badge TEXT, goal INT, progress INT, earned_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.badge, p.goal, p.progress, b.earned_at
    FROM public.badge_progress(auth.uid()) p
    LEFT JOIN public.user_badges b ON b.user_id = auth.uid() AND b.badge = p.badge;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Buying and wearing
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.my_coins()
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.coin_balance(auth.uid());
$$;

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

-- Wear an item I own, or NULL for the default look of that kind
CREATE OR REPLACE FUNCTION public.equip_item(p_kind TEXT, p_item TEXT)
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
    IF p_kind NOT IN ('theme', 'frame', 'name_color', 'title', 'font', 'confetti') THEN
        RAISE EXCEPTION 'Unknown kind of item.';
    END IF;
    IF p_item IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.owned_items o JOIN public.shop_items s ON s.id = o.item_id
        WHERE o.user_id = me AND o.item_id = p_item AND s.kind = p_kind
    ) THEN
        RAISE EXCEPTION 'Buy it first.';
    END IF;
    INSERT INTO public.equipped_items (user_id) VALUES (me) ON CONFLICT (user_id) DO NOTHING;
    EXECUTE format('UPDATE public.equipped_items SET %I = $1, updated_at = now() WHERE user_id = $2', p_kind)
    USING p_item, me;
END;
$$;

-- Pin up to 3 earned badges to show on my profile
CREATE OR REPLACE FUNCTION public.pin_badges(p_badges TEXT[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    wanted TEXT[] := coalesce(p_badges, '{}');
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF cardinality(wanted) > 3 THEN
        RAISE EXCEPTION 'Pin up to 3 badges.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM unnest(wanted) w
        WHERE NOT EXISTS (SELECT 1 FROM public.user_badges b WHERE b.user_id = me AND b.badge = w)
    ) THEN
        RAISE EXCEPTION 'You can only pin badges you''ve earned.';
    END IF;
    INSERT INTO public.equipped_items (user_id, pinned_badges) VALUES (me, wanted)
    ON CONFLICT (user_id) DO UPDATE SET pinned_badges = EXCLUDED.pinned_badges, updated_at = now();
END;
$$;

-- The looks of everyone in a chat I'm an active member of (me included): frame, name color, title, name font and
-- pinned badges. Not their theme or confetti, which are only theirs, and nothing else about them.
CREATE OR REPLACE FUNCTION public.conversation_flair(p_conversation BIGINT)
RETURNS TABLE (user_id UUID, frame TEXT, name_color TEXT, title TEXT, font TEXT, badges TEXT[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT member.user_id, e.frame, e.name_color, e.title, e.font, e.pinned_badges
    FROM public.conversation_members member
    JOIN public.equipped_items e ON e.user_id = member.user_id
    WHERE member.conversation_id = p_conversation
      AND member.left_at IS NULL
      AND EXISTS (SELECT 1 FROM public.my_study_conversations() c WHERE c.conversation_id = p_conversation);
$$;

REVOKE EXECUTE ON FUNCTION public.my_quests(), public.claim_quest(TEXT), public.sync_rewards(), public.my_badges(),
    public.my_coins(), public.buy_item(TEXT), public.equip_item(TEXT, TEXT), public.pin_badges(TEXT[]),
    public.conversation_flair(BIGINT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_quests(), public.claim_quest(TEXT), public.sync_rewards(), public.my_badges(),
    public.my_coins(), public.buy_item(TEXT), public.equip_item(TEXT, TEXT), public.pin_badges(TEXT[]),
    public.conversation_flair(BIGINT) TO authenticated;
