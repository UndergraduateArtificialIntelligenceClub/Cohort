-- Checks that no function in public runs an UPDATE or DELETE without a WHERE clause.
-- supabase/migrations/20270104100000_member_number_safeupdate.sql.
--
-- Why: the API's database connections load safeupdate, which refuses those statements, even inside a
-- SECURITY DEFINER function. The SQL Editor (and CI) don't load it, so such a function passes every test and then
-- fails for real users. That's how give_member_number() stopped new accounts agreeing to the Terms. A one-row table
-- still needs one (WHERE only_one). One-time UPDATEs in a migration itself are fine: they run in the SQL Editor.
--
-- How to run: paste the whole file into Supabase → SQL Editor and run it, or
-- `psql "$DATABASE_URL" -f supabase/scripts/test_no_bare_updates.sql`. Reads only.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops with an
-- error starting with "FAIL:".

BEGIN;

DO $$
DECLARE
    found TEXT;
BEGIN
    -- Split each function's body into statements (comments taken out first) and look for an UPDATE or DELETE
    -- with no WHERE. An INSERT ... ON CONFLICT DO UPDATE is fine, so those are skipped.
    SELECT string_agg(DISTINCT p.proname, ', ')
    INTO found
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN LATERAL unnest(string_to_array(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), ';')) AS s
    WHERE n.nspname = 'public'
      AND p.prolang IN (SELECT oid FROM pg_language WHERE lanname IN ('plpgsql', 'sql'))
      AND s ~* '\m(update|delete\s+from)\s+[a-z_.]+'
      AND s !~* '\mwhere\M'
      AND s !~* 'on\s+conflict';
    IF found IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: these functions have an UPDATE or DELETE without a WHERE, which the API refuses: %', found;
    END IF;
    RAISE NOTICE 'ok: every UPDATE and DELETE in a function has a WHERE';
END;
$$;

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
