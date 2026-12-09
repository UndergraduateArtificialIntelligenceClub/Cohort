-- Team members can review their own bug reports. Run after 20261228100000_tangerine_app_font.sql. Safe to run twice.
--
-- 20261225100000_bug_reports.sql refused to let someone on the team pay or close a report they sent themselves. The
-- team is small and its members use Cohort too, so that left their own reports stuck open. Now they can, and
-- admin_bug_reports() says which ones are theirs (`mine`), still without saying who sent anyone else's. Each report
-- still pays once, from 0 to 1000 coins.

-- Open reports (oldest first, so none wait forever), or the 50 most recently reviewed. Never who sent them, except
-- `mine`: whether I sent it. Its columns changed, so it's dropped and made again.
DROP FUNCTION IF EXISTS public.admin_bug_reports(BOOLEAN);
CREATE FUNCTION public.admin_bug_reports(p_reviewed BOOLEAN DEFAULT false)
RETURNS TABLE (
    id BIGINT,
    body TEXT,
    page TEXT,
    device TEXT,
    created_at TIMESTAMPTZ,
    status TEXT,
    coins INT,
    note TEXT,
    reviewed_at TIMESTAMPTZ,
    sender_reports INT,
    sender_paid INT,
    mine BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.metrics_admins WHERE user_id = auth.uid()) THEN
        RAISE EXCEPTION 'Not allowed.';
    END IF;
    RETURN QUERY
    SELECT r.id, r.body, r.page, r.device, r.created_at, r.status, r.coins, r.note, r.reviewed_at,
           (SELECT count(*)::int FROM public.bug_reports o WHERE o.user_id = r.user_id),
           (SELECT count(*)::int FROM public.bug_reports o WHERE o.user_id = r.user_id AND o.status = 'paid'),
           r.user_id = auth.uid()
    FROM public.bug_reports r
    WHERE (r.status = 'open') <> p_reviewed
    ORDER BY CASE WHEN p_reviewed THEN r.reviewed_at END DESC NULLS LAST, r.created_at ASC
    LIMIT CASE WHEN p_reviewed THEN 50 ELSE 200 END;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_bug_reports(BOOLEAN) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_bug_reports(BOOLEAN) TO authenticated;

-- Pay a report (p_coins > 0) or close it without coins (0). Once only. Team members can review their own.
CREATE OR REPLACE FUNCTION public.review_bug_report(p_report BIGINT, p_coins INT, p_note TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    report public.bug_reports;
    reply TEXT := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
    IF me IS NULL OR NOT EXISTS (SELECT 1 FROM public.metrics_admins WHERE user_id = me) THEN
        RAISE EXCEPTION 'Not allowed.';
    END IF;
    IF p_coins IS NULL OR p_coins < 0 OR p_coins > 1000 THEN
        RAISE EXCEPTION 'Coins must be from 0 to 1000.';
    END IF;
    IF char_length(reply) > 300 THEN
        RAISE EXCEPTION 'Keep the note under 300 characters.';
    END IF;
    SELECT * INTO report FROM public.bug_reports WHERE id = p_report FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That report doesn''t exist.';
    END IF;
    IF report.status <> 'open' THEN
        RAISE EXCEPTION 'That report was already reviewed.';
    END IF;

    UPDATE public.bug_reports
    SET status = CASE WHEN p_coins > 0 THEN 'paid' ELSE 'closed' END,
        coins = p_coins, note = reply, reviewed_at = now()
    WHERE id = p_report;

    IF p_coins > 0 THEN
        INSERT INTO public.coin_ledger (user_id, amount, reason, ref)
        VALUES (report.user_id, p_coins, 'bug_report', p_report::text)
        ON CONFLICT (user_id, reason, ref) DO NOTHING;
    END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.review_bug_report(BIGINT, INT, TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.review_bug_report(BIGINT, INT, TEXT) TO authenticated;
