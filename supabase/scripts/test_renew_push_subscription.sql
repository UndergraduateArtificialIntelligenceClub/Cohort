-- Tests for supabase/migrations/20261209100000_renew_push_subscription.sql (#51).
--
-- How to run: after running that migration, paste the whole file into Supabase → SQL Editor and run it,
-- or `psql "$DATABASE_URL" -f supabase/scripts/test_renew_push_subscription.sql`.
--
-- It adds two test users and their push subscriptions inside one transaction that is rolled back at the end, so
-- nothing is kept. Run the whole file at once; running only part may skip the ROLLBACK.
--
-- Result: if every check passes, the last result is a row "ALL TESTS PASSED". If a check fails, it stops
-- with an error starting with "FAIL:".

BEGIN;

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-4000-8000-000000005101', 'test-renew-1@ualberta.ca'),
    ('00000000-0000-4000-8000-000000005102', 'test-renew-2@ualberta.ca');

INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth, updated_at) VALUES
    ('https://fcm.googleapis.com/fcm/send/zztest-old', '00000000-0000-4000-8000-000000005101', 'oldkey', 'oldsecret', now() - interval '2 days'),
    ('https://fcm.googleapis.com/fcm/send/zztest-other', '00000000-0000-4000-8000-000000005102', 'otherkey', 'othersecret', now());

CREATE FUNCTION pg_temp.expect(what TEXT, got TEXT, want TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL: %: got "%", expected "%"', what, got, want; END IF;
END;
$$;
CREATE FUNCTION pg_temp.owner_of(p_endpoint TEXT) RETURNS TEXT LANGUAGE sql AS $$
    SELECT coalesce((SELECT right(user_id::text, 4) FROM public.push_subscriptions WHERE endpoint = p_endpoint), 'none')
$$;
GRANT EXECUTE ON FUNCTION pg_temp.expect(TEXT, TEXT, TEXT) TO anon;

-- The service worker has no login, so everything below runs as anon, the way the request arrives
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);

-- The wrong secret moves nothing: knowing someone's push address isn't enough
SELECT pg_temp.expect('wrong secret',
    public.renew_push_subscription('https://fcm.googleapis.com/fcm/send/zztest-old', 'guess',
        'https://fcm.googleapis.com/fcm/send/zztest-new', 'newkey', 'newsecret')::text, 'false');
-- An address the server doesn't have (turned off, or removed as expired) moves nothing either
SELECT pg_temp.expect('unknown address',
    public.renew_push_subscription('https://fcm.googleapis.com/fcm/send/zztest-missing', 'oldsecret',
        'https://fcm.googleapis.com/fcm/send/zztest-new', 'newkey', 'newsecret')::text, 'false');

-- Only the browsers' real push services, as in save_push_subscription
DO $$
BEGIN
    PERFORM public.renew_push_subscription('https://fcm.googleapis.com/fcm/send/zztest-old', 'oldsecret',
        'https://evil.example.com/hook', 'newkey', 'newsecret');
    RAISE EXCEPTION 'FAIL: a non-push address was accepted';
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
END;
$$;

-- The real renewal: the old address goes, the new one belongs to the same person with its new keys
SELECT pg_temp.expect('renewal',
    public.renew_push_subscription('https://fcm.googleapis.com/fcm/send/zztest-old', 'oldsecret',
        'https://fcm.googleapis.com/fcm/send/zztest-new', 'newkey', 'newsecret')::text, 'true');

-- The old secret can't be used a second time
SELECT pg_temp.expect('old secret reused',
    public.renew_push_subscription('https://fcm.googleapis.com/fcm/send/zztest-old', 'oldsecret',
        'https://fcm.googleapis.com/fcm/send/zztest-new2', 'newkey', 'newsecret')::text, 'false');

-- Moving onto an address someone else had: one browser notifies one person
SELECT pg_temp.expect('takes over an address',
    public.renew_push_subscription('https://fcm.googleapis.com/fcm/send/zztest-new', 'newsecret',
        'https://fcm.googleapis.com/fcm/send/zztest-other', 'takenkey', 'takensecret')::text, 'true');

RESET ROLE;

SELECT pg_temp.expect('old address removed', pg_temp.owner_of('https://fcm.googleapis.com/fcm/send/zztest-old'), 'none');
SELECT pg_temp.expect('in-between address removed', pg_temp.owner_of('https://fcm.googleapis.com/fcm/send/zztest-new'), 'none');
SELECT pg_temp.expect('final address owner', pg_temp.owner_of('https://fcm.googleapis.com/fcm/send/zztest-other'), '5101');
SELECT pg_temp.expect('final keys',
    (SELECT p256dh || '/' || auth FROM public.push_subscriptions WHERE endpoint = 'https://fcm.googleapis.com/fcm/send/zztest-other'),
    'takenkey/takensecret');
-- Fresh, so the sender's one-hour grace for "gone" answers applies to it
SELECT pg_temp.expect('updated now',
    (SELECT (updated_at > now() - interval '1 minute')::text FROM public.push_subscriptions
     WHERE endpoint = 'https://fcm.googleapis.com/fcm/send/zztest-other'), 'true');
SELECT pg_temp.expect('person 2 has no device left',
    (SELECT count(*)::text FROM public.push_subscriptions WHERE user_id = '00000000-0000-4000-8000-000000005102'), '0');

SELECT 'ALL TESTS PASSED' AS result;

ROLLBACK;
