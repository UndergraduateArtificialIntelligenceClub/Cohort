-- Tests for Mono leaving the shop, member numbers, the First 100 / First 500 badges and the secret badge:
-- supabase/migrations/20261230140000_remove_mono_theme.sql and 20261230150000_member_numbers_secret_badge.sql.
--
-- How to run: after running those migrations, paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_member_numbers_secret_badge.sql`. One transaction, rolled back at
-- the end, so it doesn't use up member numbers or change the real secret code.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data, created_at) VALUES
    ('00000000-0000-4000-8000-0000000005a0', 'test-member-a@ualberta.ca', '{"full_name": "Ada Test"}', now()),
    ('00000000-0000-4000-8000-0000000005a1', 'test-member-b@ualberta.ca', '{"full_name": "Ben Test"}', now());

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000005a0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000005a1';
    na INT;
    nb INT;
BEGIN
    -- Mono is gone, and the refund reason exists
    IF EXISTS (SELECT 1 FROM public.shop_items WHERE id = 'theme-mono') THEN
        RAISE EXCEPTION 'FAIL: Mono is still in the shop';
    END IF;
    INSERT INTO public.coin_ledger (user_id, amount, reason, ref) VALUES (a, 400, 'refund', 'theme-mono');
    DELETE FROM public.coin_ledger WHERE user_id = a AND reason = 'refund';
    RAISE NOTICE 'ok: Mono left the shop and refunds can be recorded';

    -- Agreeing to the Terms hands out the next numbers, in order, once each
    INSERT INTO public.terms_acceptances (user_id, version) VALUES (a, 'test-v1');
    INSERT INTO public.terms_acceptances (user_id, version) VALUES (b, 'test-v1');
    INSERT INTO public.terms_acceptances (user_id, version) VALUES (a, 'test-v2');
    SELECT number INTO na FROM public.member_numbers WHERE user_id = a;
    SELECT number INTO nb FROM public.member_numbers WHERE user_id = b;
    IF na IS NULL OR nb IS DISTINCT FROM na + 1 THEN
        RAISE EXCEPTION 'FAIL: member numbers weren''t handed out in order (% then %)', na, nb;
    END IF;
    IF (SELECT count(*) FROM public.member_numbers WHERE user_id = a) <> 1
       OR (SELECT last_number FROM public.member_counter) <> nb THEN
        RAISE EXCEPTION 'FAIL: agreeing to a second Terms version used up a number';
    END IF;
    RAISE NOTICE 'ok: members are numbered in order, once each';

    -- #1 to #100 get First 100, #101 to #500 First 500 (and not both), nobody after
    IF public.founding_badge(1) <> 'first-100' OR public.founding_badge(100) <> 'first-100'
       OR public.founding_badge(101) <> 'first-500' OR public.founding_badge(500) <> 'first-500'
       OR public.founding_badge(501) IS NOT NULL OR public.founding_badge(NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: the founding badge cutoffs are wrong';
    END IF;
    RAISE NOTICE 'ok: First 100 is #1-#100, First 500 is #101-#500';

    -- The secret, set by the team; case and punctuation don't matter
    PERFORM public.set_secret_code('Test Secret 42');
END;
$$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    a CONSTANT UUID := '00000000-0000-4000-8000-0000000005a0';
    b CONSTANT UUID := '00000000-0000-4000-8000-0000000005a1';
    got TEXT[];
BEGIN
    -- Nobody can read the code, the finds or the numbers of others
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM 1 FROM public.secret_code;
        RAISE EXCEPTION 'FAIL: the secret code''s table can be read';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.set_secret_code('mine now');
        RAISE EXCEPTION 'FAIL: a user could set the secret code';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    IF (SELECT count(*) FROM public.member_numbers) <> 1 OR public.my_member_number() IS NULL THEN
        RAISE EXCEPTION 'FAIL: someone can see other people''s member numbers, or not their own';
    END IF;

    -- Locked, the secret badge is listed; the founding ones only to people who get them
    SELECT array_agg(badge) INTO got FROM public.my_badges();
    IF NOT 'secret' = ANY (got) THEN
        RAISE EXCEPTION 'FAIL: the secret badge isn''t listed before it''s found';
    END IF;
    IF (public.founding_badge(public.my_member_number()) IS NULL) AND ('first-100' = ANY (got) OR 'first-500' = ANY (got)) THEN
        RAISE EXCEPTION 'FAIL: a founding badge is listed to someone who can''t get it';
    END IF;

    -- A wrong guess is false; the right one, in any case and spacing, is true and earns the badge and its frame
    IF public.try_secret_code('nope') THEN
        RAISE EXCEPTION 'FAIL: a wrong code was accepted';
    END IF;
    IF NOT public.try_secret_code('test-SECRET 42!') THEN
        RAISE EXCEPTION 'FAIL: the right code wasn''t accepted';
    END IF;
    PERFORM public.sync_rewards();
    IF NOT EXISTS (SELECT 1 FROM public.user_badges WHERE user_id = a AND badge = 'secret')
       OR NOT EXISTS (SELECT 1 FROM public.owned_items WHERE user_id = a AND item_id = 'name-glitch')
       OR NOT EXISTS (SELECT 1 FROM public.coin_ledger WHERE user_id = a AND reason = 'badge' AND ref = 'secret') THEN
        RAISE EXCEPTION 'FAIL: finding the secret didn''t earn the badge, its glitch name and its coins';
    END IF;
    RAISE NOTICE 'ok: the secret code earns the badge and the glitch name';

    -- The glitch name can't be bought, only earned
    PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM public.buy_item('name-glitch');
        RAISE EXCEPTION 'FAIL: the glitch name was bought';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;

    -- 20 wrong guesses a day, then even the right code is refused until tomorrow
    FOR i IN 1..20 LOOP
        PERFORM public.try_secret_code('guess ' || i);
    END LOOP;
    IF public.try_secret_code('test secret 42') THEN
        RAISE EXCEPTION 'FAIL: guessing wasn''t capped at 20 a day';
    END IF;
    RAISE NOTICE 'ok: the glitch name is earned only, and guesses are capped';
END;
$$;

RESET ROLE;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
