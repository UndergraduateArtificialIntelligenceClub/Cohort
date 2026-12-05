-- Lets the service worker move a device's notifications to the new push address when the browser renews its
-- subscription on its own (#51). Browsers do this now and then (Firefox when its push service resets, Chrome
-- when a subscription expires) and fire "pushsubscriptionchange" in frontend/public/sw.js. The server only knew
-- the old address, which the push service now answers with "gone", so reminders stopped until the person opened
-- Cohort again and syncNotifications re-saved it.
--
-- The service worker has no login (that lives in the page), so this is callable without one. What proves it's the
-- same device is the old subscription's auth secret: 16 random bytes only the browser and this table know, never
-- shown anywhere. The new subscription stays with whoever owned the old one. Safe to run twice.

CREATE OR REPLACE FUNCTION public.renew_push_subscription(
    p_old_endpoint TEXT,
    p_old_auth TEXT,
    p_endpoint TEXT,
    p_p256dh TEXT,
    p_auth TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user UUID;
BEGIN
    -- Same rule as save_push_subscription: only the browsers' real push services
    IF p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/' THEN
        RAISE EXCEPTION 'That isn''t a browser push address.';
    END IF;

    DELETE FROM public.push_subscriptions
    WHERE endpoint = p_old_endpoint AND auth = p_old_auth
    RETURNING user_id INTO v_user;

    -- Unknown, or already gone: turned off, logged out, or the sender removed it as expired. The app saves the
    -- new one itself next time it's opened.
    IF v_user IS NULL THEN
        RETURN FALSE;
    END IF;

    -- One browser notifies one person, as in save_push_subscription. A device swaps one address for another,
    -- so the 10-device limit can't be passed here.
    INSERT INTO public.push_subscriptions (endpoint, user_id, p256dh, auth)
    VALUES (p_endpoint, v_user, p_p256dh, p_auth)
    ON CONFLICT (endpoint) DO UPDATE
    SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = now();
    RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.renew_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT) FROM public;
GRANT EXECUTE ON FUNCTION public.renew_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
