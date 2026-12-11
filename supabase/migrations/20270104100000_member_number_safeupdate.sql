-- Fixes "Couldn't save that" on the "Before you start" screen: since 20261230150000_member_numbers_secret_badge.sql,
-- no new account could agree to the Terms, so nobody new could get into the app. Run after
-- 20270103110000_price_by_rarity_trim_shop.sql. Safe to run twice.
--
-- Agreeing (accept_terms()) hands out a member number through give_member_number(), which bumped the counter with
-- an UPDATE that had no WHERE clause (member_counter has one row, so it didn't need one). But the API's database
-- connections load safeupdate, which refuses any UPDATE or DELETE without a WHERE, even inside a SECURITY DEFINER
-- function, so every agreement failed and rolled back. The SQL Editor doesn't load safeupdate, which is why the
-- migration and its test ran fine there. Same function, now with WHERE only_one on both updates.
-- test_no_bare_updates.sql checks that no function in public has an UPDATE or DELETE without a WHERE again.

CREATE OR REPLACE FUNCTION public.give_member_number(p_user UUID, p_at TIMESTAMPTZ DEFAULT now())
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    next_number INT;
BEGIN
    -- WHERE only_one: the API refuses an UPDATE without a WHERE (safeupdate), even on a one-row table
    UPDATE public.member_counter SET last_number = last_number + 1 WHERE only_one
    RETURNING last_number INTO next_number;
    -- Already numbered (agreeing to a later Terms version): hand the number back
    IF EXISTS (SELECT 1 FROM public.member_numbers WHERE user_id = p_user) THEN
        UPDATE public.member_counter SET last_number = last_number - 1 WHERE only_one;
        RETURN;
    END IF;
    INSERT INTO public.member_numbers (user_id, number, numbered_at) VALUES (p_user, next_number, p_at);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.give_member_number(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
