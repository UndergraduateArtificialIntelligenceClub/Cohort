-- Bug reports: a "Report a bug" button for everyone (the account menu), and coins from the team for each report,
-- by how big the problem was. Run after 20261224100000_app_font_refresh.sql. Safe to run twice.
--
-- Reports go to the team's /admin page (only people in metrics_admins, 20261127140000_usage_events.sql). The team
-- sees what was written, the page it was sent from and the browser, plus how many reports that person has sent and
-- how many were paid (to spot coin farming), but never who sent it: no name, email or id, as the Privacy Policy says
-- of /admin. The team picks the coins for each one, from 0 (a duplicate, or not a bug) to 1000, and can add a short
-- note the reporter sees. Each report pays once (coin_ledger's reason 'bug_report', ref = the report's id), and
-- nobody can pay their own.
--
-- Someone can send 5 reports an Edmonton day, so the button can't be used to flood the team.

-- ---------------------------------------------------------------------------------------------------
-- The reports
-- ---------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.bug_reports (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 10 AND 2000),
    -- The page it was sent from (the path only, never the query) and the browser, to reproduce it
    page TEXT CHECK (page IS NULL OR char_length(page) <= 200),
    device TEXT CHECK (device IS NULL OR char_length(device) <= 300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- open: not looked at yet. paid: the team paid coins for it. closed: looked at, no coins.
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'closed')),
    coins INT CHECK (coins IS NULL OR coins BETWEEN 0 AND 1000),
    -- The team's reply, shown to the reporter
    note TEXT CHECK (note IS NULL OR char_length(note) <= 300),
    reviewed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS bug_reports_user_idx ON public.bug_reports (user_id, created_at);
CREATE INDEX IF NOT EXISTS bug_reports_open_idx ON public.bug_reports (created_at) WHERE status = 'open';

-- People read their own reports (to see what the team said); everything else goes through the functions below
ALTER TABLE public.bug_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bug_reports FROM anon, authenticated;
GRANT SELECT ON public.bug_reports TO authenticated;

DROP POLICY IF EXISTS bug_reports_read_own ON public.bug_reports;
CREATE POLICY bug_reports_read_own ON public.bug_reports
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

-- A new reason coins can be paid for. Same list as 20261219100000_starter_quests.sql, plus 'bug_report'.
ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_reason_check;
ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_reason_check
    CHECK (reason IN ('deadline', 'streak', 'planner', 'quest', 'badge', 'welcome', 'purchase', 'starter', 'bug_report'));

-- ---------------------------------------------------------------------------------------------------
-- Sending one
-- ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.report_bug(p_body TEXT, p_page TEXT DEFAULT NULL, p_device TEXT DEFAULT NULL)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    me UUID := auth.uid();
    msg TEXT := btrim(coalesce(p_body, ''));
    new_id BIGINT;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in first.';
    END IF;
    IF char_length(msg) < 10 THEN
        RAISE EXCEPTION 'Say a bit more about what went wrong.';
    END IF;
    IF char_length(msg) > 2000 THEN
        RAISE EXCEPTION 'That''s too long. Keep it under 2000 characters.';
    END IF;
    IF (
        SELECT count(*) FROM public.bug_reports
        WHERE user_id = me AND public.edmonton_day(created_at) = public.edmonton_day(now())
    ) >= 5 THEN
        RAISE EXCEPTION 'That''s 5 reports today. Thanks! Send more tomorrow.';
    END IF;
    INSERT INTO public.bug_reports (user_id, body, page, device)
    VALUES (me, msg, left(nullif(btrim(p_page), ''), 200), left(nullif(btrim(p_device), ''), 300))
    RETURNING id INTO new_id;
    RETURN new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.report_bug(TEXT, TEXT, TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.report_bug(TEXT, TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- The team's side, on /admin
-- ---------------------------------------------------------------------------------------------------

-- Open reports (oldest first, so none wait forever), or the 50 most recently reviewed. Never who sent them.
CREATE OR REPLACE FUNCTION public.admin_bug_reports(p_reviewed BOOLEAN DEFAULT false)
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
    sender_paid INT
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
           (SELECT count(*)::int FROM public.bug_reports o WHERE o.user_id = r.user_id AND o.status = 'paid')
    FROM public.bug_reports r
    WHERE (r.status = 'open') <> p_reviewed
    ORDER BY CASE WHEN p_reviewed THEN r.reviewed_at END DESC NULLS LAST, r.created_at ASC
    LIMIT CASE WHEN p_reviewed THEN 50 ELSE 200 END;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_bug_reports(BOOLEAN) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_bug_reports(BOOLEAN) TO authenticated;

-- Pay a report (p_coins > 0) or close it without coins (0). Once only.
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
    IF report.user_id = me THEN
        RAISE EXCEPTION 'Someone else on the team has to review your own report.';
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
