-- Tests for rarity, limited-time drops, earned-only items and display names:
-- supabase/migrations/20261218100000_rarity_drops_display_names.sql.
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_rarity_drops_names.sql`. One transaction, rolled back at the end.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-4000-8000-0000000004a0', 'test-names-a@ualberta.ca', '{"full_name": "Ada Lovelace"}'),
    ('00000000-0000-4000-8000-0000000004b0', 'test-names-b@ualberta.ca', '{"full_name": "Grace Hopper"}');
INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
VALUES ('00000000-0000-4000-8000-0000000004a0', 3000, 'welcome', 'welcome');
INSERT INTO public.study_matches (course, user_a, user_b, user_a_name, user_b_name)
VALUES ('CMPUT 174', '00000000-0000-4000-8000-0000000004a0', '00000000-0000-4000-8000-0000000004b0', 'Ada', 'Grace');

-- Drops in the test, whatever today is: one on sale now, one that ended, one that hasn't started
UPDATE public.shop_items SET sold_from = NULL, sold_until = now() + interval '3 days' WHERE id = 'frame-frost';
UPDATE public.shop_items SET sold_from = NULL, sold_until = now() - interval '1 day' WHERE id = 'title-finals-szn';
UPDATE public.shop_items SET sold_from = now() + interval '1 day', sold_until = now() + interval '9 days'
WHERE id = 'theme-snowfall';

DO $$
BEGIN
    -- frame-ring was the common frame here until 20270103110000_price_by_rarity_trim_shop.sql took it out
    IF (SELECT rarity FROM public.shop_items WHERE id = 'title-night-owl') <> 'common'
       -- Rare, then Uncommon since 20270103100000_shop_rarity_tiers.sql
       OR (SELECT rarity FROM public.shop_items WHERE id = 'theme-matcha') <> 'uncommon'
       OR (SELECT rarity FROM public.shop_items WHERE id = 'frame-gold') <> 'epic'
       OR (SELECT rarity FROM public.shop_items WHERE id = 'frame-orbit') <> 'legendary'
       OR (SELECT rarity FROM public.shop_items WHERE id = 'frame-laurel') <> 'legendary' THEN
        RAISE EXCEPTION 'FAIL: rarity wasn''t set by price';
    END IF;
    RAISE NOTICE 'ok: rarity';
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a0', 'role', 'authenticated')::text, true);

    -- ---------- Drops ----------
    PERFORM public.buy_item('frame-frost');
    IF NOT EXISTS (SELECT 1 FROM public.owned_items WHERE item_id = 'frame-frost') THEN
        RAISE EXCEPTION 'FAIL: a live drop couldn''t be bought';
    END IF;
    BEGIN
        PERFORM public.buy_item('title-finals-szn');
        RAISE EXCEPTION 'FAIL: an ended drop was bought';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM public.buy_item('theme-snowfall');
        RAISE EXCEPTION 'FAIL: a drop was bought before it started';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- ---------- Earned only ----------
    BEGIN
        PERFORM public.buy_item('title-streak-legend');
        RAISE EXCEPTION 'FAIL: an earned-only item was bought';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    IF public.my_coins() <> 3000 - (SELECT price FROM public.shop_items WHERE id = 'frame-frost') THEN
        RAISE EXCEPTION 'FAIL: % coins left after the drops', public.my_coins();
    END IF;
    RAISE NOTICE 'ok: drops sell only in their window, earned-only items never sell';
END;
$$;

RESET ROLE;
-- Earn the 25-in-a-row badge, as sync_rewards would have
INSERT INTO public.user_badges (user_id, badge) VALUES ('00000000-0000-4000-8000-0000000004a0', 'streak-25');
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    shown TEXT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a0', 'role', 'authenticated')::text, true);

    PERFORM public.sync_rewards();
    IF NOT EXISTS (SELECT 1 FROM public.owned_items WHERE item_id = 'title-streak-legend') THEN
        RAISE EXCEPTION 'FAIL: the earned-only item didn''t come with its badge';
    END IF;
    IF EXISTS (SELECT 1 FROM public.owned_items WHERE item_id = 'frame-laurel') THEN
        RAISE EXCEPTION 'FAIL: an earned-only item came without its badge';
    END IF;
    PERFORM public.equip_item('title', 'title-streak-legend');
    PERFORM public.sync_rewards();
    RAISE NOTICE 'ok: earned-only items come with their badge and can be worn';

    -- ---------- Display names ----------
    shown := public.set_display_name('  Ada   L ');
    IF shown <> 'Ada L' THEN
        RAISE EXCEPTION 'FAIL: the display name came back as %', shown;
    END IF;
    IF (SELECT user_a_name FROM public.study_matches WHERE user_a = auth.uid()) <> 'Ada L' THEN
        RAISE EXCEPTION 'FAIL: the pair chat still has the old name';
    END IF;
    IF (SELECT display_name FROM public.profiles) <> 'Ada L' THEN
        RAISE EXCEPTION 'FAIL: the display name wasn''t saved in profiles';
    END IF;

    -- A typo fix straight away is fine
    PERFORM public.set_display_name('Addie');
    -- Refused names
    DECLARE
        bad TEXT;
    BEGIN
        FOREACH bad IN ARRAY ARRAY['Ada2', 'ada@ualberta.ca', 'ada.ca/x', 'Twentyone characterss', 'f u c k',
                                   'Cohort Team', '😀', '.Ada', 'Fuck it'] LOOP
            BEGIN
                PERFORM public.set_display_name(bad);
                RAISE EXCEPTION 'FAIL: "%" was allowed as a display name', bad;
            EXCEPTION WHEN raise_exception THEN
                IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
            END;
        END LOOP;
    END;
    IF NOT public.display_name_ok('Zoë') OR NOT public.display_name_ok('小明') OR NOT public.display_name_ok('Mary-Jane O''Neil')
       OR NOT public.display_name_ok('Scunthorpe') OR NOT public.display_name_ok('Dick') THEN
        RAISE EXCEPTION 'FAIL: a fine name was refused';
    END IF;
    RAISE NOTICE 'ok: display names are checked, saved, and shown in pair chats';
END;
$$;

RESET ROLE;
-- Pretend the last change was an hour ago: past the typo window, inside the week
UPDATE public.profiles SET display_name_changed_at = now() - interval '1 hour'
WHERE user_id = '00000000-0000-4000-8000-0000000004a0';
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    shown TEXT;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000004a0', 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM public.set_display_name('Ace');
        RAISE EXCEPTION 'FAIL: the name changed twice in a week';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
        IF SQLERRM NOT LIKE 'You can change your name again on %' THEN
            RAISE EXCEPTION 'FAIL: unexpected error %', SQLERRM;
        END IF;
    END;
    -- Saving the same name again isn't a change
    PERFORM public.set_display_name('Addie');
    -- Going back to the first name is always allowed
    shown := public.set_display_name(NULL);
    IF shown <> 'Ada' THEN
        RAISE EXCEPTION 'FAIL: clearing the name showed %', shown;
    END IF;
    IF (SELECT user_a_name FROM public.study_matches WHERE user_a = auth.uid()) <> 'Ada' THEN
        RAISE EXCEPTION 'FAIL: the pair chat didn''t go back to the first name';
    END IF;
    RAISE NOTICE 'ok: once a week, and back to the first name any time';
END;
$$;

RESET ROLE;

DO $$
BEGIN
    -- A name put in the account metadata some other way still has to pass
    IF public.study_buddy_first_name('{"full_name": "Grace Hopper", "display_name": "grace@ualberta.ca"}') <> 'Grace'
       OR public.study_buddy_first_name('{"full_name": "Grace Hopper", "display_name": "Amazing Grace"}') <> 'Amazing Grace'
       OR public.study_buddy_first_name('{}') <> 'Classmate' THEN
        RAISE EXCEPTION 'FAIL: study_buddy_first_name doesn''t check the display name';
    END IF;
    RAISE NOTICE 'ok: names from metadata are checked where they''re read';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
