import { useEffect, useState, type FormEvent } from "react";
import { MAX_REPORT, MIN_REPORT, myBugReports, reportBug, type MyBugReport } from "../lib/bugReports";
import { refreshCoins } from "../lib/coins";
import { Coin } from "./Flair";
import Sheet from "./Sheet";

// Report a bug, from the account menu (lib/bugReports.ts). The team reads every one on /admin and pays coins for
// real bugs, more for bigger ones; under the box, your last reports show what the team decided and said.

function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "America/Edmonton" });
}

function BugReport({ onClose }: { onClose: () => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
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
      await reportBug(body.trim());
      setBody("");
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the report.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="Report a bug" onClose={() => !busy && onClose()}>
      {sent ? (
        <div className="space-y-3" role="status">
          <p className="font-semibold">Thanks, the team has it.</p>
          <p className="muted text-sm">
            We'll look at it soon. If it's a real bug, coins land in your Locker, more for bigger ones, and you'll see
            what we said below.
          </p>
          <div className="modal-actions justify-end">
            <button type="button" className="btn" onClick={() => setSent(false)}>
              Report another
            </button>
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" aria-busy={busy}>
          <p className="muted text-sm">
            Something broken or wrong? Tell us what you did and what happened. The team reads every report and pays
            coins for real bugs: the bigger the problem, the more coins. We see what you write, the page you're on and
            your browser, never your name.
          </p>
          <label className="field">
            <span className="field-label">What went wrong</span>
            <textarea
              className="input min-h-28"
              value={body}
              minLength={MIN_REPORT}
              maxLength={MAX_REPORT}
              required
              disabled={busy}
              placeholder="I ticked Lab 4 on the calendar, but it still shows in This week."
              onChange={(e) => setBody(e.target.value)}
              autoFocus
            />
          </label>
          {error && (
            <p role="alert" className="error-text">
              {error}
            </p>
          )}
          <div className="modal-actions justify-end">
            <button type="button" className="btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || body.trim().length < MIN_REPORT}>
              {busy && <span className="spinner" />}
              Send report
            </button>
          </div>
        </form>
      )}

      {mine && mine.length > 0 && (
        <section className="bug-mine" aria-labelledby="bug-mine-title">
          <h3 id="bug-mine-title" className="eyebrow">
            Your reports
          </h3>
          <ul>
            {mine.map((r) => (
              <li key={r.id}>
                <span className="bug-mine-body">{r.body}</span>
                <span className="bug-mine-meta">
                  {dayLabel(r.created_at)} ·{" "}
                  {r.status === "open" ? (
                    "Waiting for the team"
                  ) : r.status === "paid" ? (
                    <span className="bug-paid">
                      <Coin /> +{r.coins}
                    </span>
                  ) : (
                    "Looked at, no coins"
                  )}
                </span>
                {r.note && <span className="bug-note">Cohort team: {r.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Sheet>
  );
}

export default BugReport;
