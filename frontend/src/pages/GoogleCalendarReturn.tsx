// Where Google's consent screen sends the student back, as /google-calendar?code=...&state=... (or ?error=...
// when they pressed Cancel). It hands the code to the backend, runs the first sync, and goes back to the page
// they pressed Connect on. Not a tab, and only reached from Google.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { IconAlert } from "../components/Icons";
import { finishGoogleConnect, syncGoogleCalendar } from "../lib/googleCalendar";

function GoogleCalendarReturn() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  // React runs effects twice in development, and a code from Google only works once
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) {
      // Cancel on Google's screen: back to Manage account, nothing changed
      navigate("/account", { replace: true });
      return;
    }
    finishGoogleConnect(code, state)
      .then((returnTo) => {
        // The first sync can take a little while (it copies every date over), so it runs while the next page
        // loads. The calendar reloads itself when it brings dates in.
        syncGoogleCalendar(true).catch(() => {
          // Tried again the next time the calendar opens
        });
        navigate(returnTo, { replace: true, state: { googleConnected: true } });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't connect Google Calendar."));
  }, [navigate]);

  return (
    <main className="page flex max-w-2xl flex-col gap-4">
      {error ? (
        <div className="panel p-5">
          <h1 className="section-title">Google Calendar didn't connect</h1>
          <p className="notice notice-error mt-3" role="alert">
            <IconAlert />
            <span>{error}</span>
          </p>
          <Link to="/account" className="btn mt-4">
            Back to Manage account
          </Link>
        </div>
      ) : (
        <p className="muted flex items-center gap-2" role="status">
          <span className="spinner" /> Connecting Google Calendar
        </p>
      )}
    </main>
  );
}

export default GoogleCalendarReturn;
