// Report a bug: its own page, linked from the footer next to Terms and Privacy (components/Footer.tsx), with room to
// say what's going on: Cohort is early, reports help, and real bugs earn coins (lib/bugReports.ts). Under the form,
// your past reports show what the team decided and said. It isn't a tab, so it starts with a way back to whichever
// tab you came from (lib/lastTab.ts), like Manage account.
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import { Coin } from "../components/Flair";
import { IconChevronLeft } from "../components/Icons";
import { MAX_REPORT, MIN_REPORT, myBugReports, reportBug, type MyBugReport } from "../lib/bugReports";
import { refreshCoins } from "../lib/coins";
import { lastTab } from "../lib/lastTab";

function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "America/Edmonton" });
}

function ReportBug() {
  // Read once: where Back goes, and the page the footer link was pressed on (sent with the report)
  const [back] = useState(lastTab);
  const location = useLocation();
  const [from] = useState<string | null>(() => (location.state as { from?: string } | null)?.from ?? null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(0);
  const [mine, setMine] = useState<MyBugReport[] | null>(null);

  useEffect(() => {
    let live = true;
    myBugReports().then((reports) => {
      if (!live) return;
      setMine(reports);
      // A report paid since the coins last loaded shows in the nav straight away
      if (reports.some((r) => r.status === "paid")) refreshCoins().catch(() => {});
    });
    return () => {
      live = false;
    };
  }, [sent]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || body.trim().length < MIN_REPORT) return;
    setBusy(true);
    setError("");
    try {
      await reportBug(body.trim(), from);
      setBody("");
      setSent((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the report.");
    } finally {
      setBusy(false);
    }
  }

  const left = body.trim().length;

  return (
    <main className="page report-page">
      <Link to={back.to} className="back-link">
        <IconChevronLeft size={18} />
        {back.label}
      </Link>

      <header className="report-head">
        <h1 className="page-title">Report a bug</h1>
        <p className="report-lead">
          Cohort is still early, and it's being built by a small team of students. Things will break now and then, and
          when they do, we'd really like to hear about it. Thanks for your patience while we get it right.
        </p>
      </header>

      <section className="report-coins" aria-labelledby="report-coins-title">
        <h2 id="report-coins-title">
          <Coin large /> Real bugs earn coins
        </h2>
        <p>
          The team reads every report. If it's a real bug, coins land in your Locker, and the bigger the problem, the
          more you get: a few for a typo or something out of place, more for something that doesn't work, and the most
          for anything that loses your work or isn't private when it should be. Duplicates and things that aren't bugs
          don't earn coins, but we still read them.
        </p>
      </section>

      {sent > 0 ? (
        <section className="report-sent" role="status">
          <h2>Thanks, the team has it.</h2>
          <p>We'll look at it soon. You'll see what we decided, and any note from us, under Your reports below.</p>
          <button type="button" className="btn btn-lg" onClick={() => setSent(0)}>
            Report something else
          </button>
        </section>
      ) : (
        <form onSubmit={submit} className="report-form" aria-busy={busy}>
          <label htmlFor="report-body" className="report-label">
            What went wrong?
          </label>
          <p id="report-tips" className="report-tips">
            What did you do, what did you expect, and what happened instead? The more detail, the faster we can fix it.
          </p>
          <textarea
            id="report-body"
            className="input report-box"
            value={body}
            minLength={MIN_REPORT}
            maxLength={MAX_REPORT}
            required
            disabled={busy}
            aria-describedby="report-tips report-privacy"
            placeholder="I ticked Lab 4 on the calendar, but it still showed in This week until I refreshed."
            onChange={(e) => setBody(e.target.value)}
          />
          {error && (
            <p role="alert" className="error-text">
              {error}
            </p>
          )}
          <div className="report-actions">
            <p id="report-privacy" className="report-privacy">
              We see what you write, the page you were on and your browser, never your name.
            </p>
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy || left < MIN_REPORT}>
              {busy && <span className="spinner" />}
              Send report
            </button>
          </div>
        </form>
      )}

      {mine && mine.length > 0 && (
        <section className="report-mine" aria-labelledby="report-mine-title">
          <h2 id="report-mine-title">Your reports</h2>
          <ul>
            {mine.map((r) => (
              <li key={r.id}>
                <p className="report-mine-body">{r.body}</p>
                <p className="report-mine-meta">
                  {dayLabel(r.created_at)} ·{" "}
                  {r.status === "open" ? (
                    "Waiting for the team"
                  ) : r.status === "paid" ? (
                    <span className="report-paid">
                      <Coin /> +{r.coins} coins
                    </span>
                  ) : (
                    "Looked at, no coins"
                  )}
                </p>
                {r.note && <p className="report-note">From the Cohort team: {r.note}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

export default ReportBug;
