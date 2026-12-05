// Google Calendar sync's controls: Connect, then which account it's synced with, Sync now and Disconnect.
// On the Manage account page (pages/Account.tsx). The Upload page's Google Calendar box (CalendarFileImport.tsx)
// has only the Connect button, through GoogleConnectButton. The rules are in lib/googleCalendar.ts.
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import {
  disconnectGoogle,
  loadGoogleStatus,
  onGoogleChanges,
  startGoogleConnect,
  syncGoogleCalendar,
  type GoogleStatus,
} from "../lib/googleCalendar";
import ConfirmDialog from "./ConfirmDialog";
import { IconAlert, IconCalendar, IconCheck } from "./Icons";

const errorText = (e: unknown, fallback: string) =>
  e instanceof TypeError ? "Couldn't reach the server. Is the backend running?" : e instanceof Error ? e.message : fallback;

// "just now", "5 min ago", "3 hours ago", "Dec 4"
function since(timestamp: string): string {
  const minutes = Math.floor((Date.now() - new Date(timestamp).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} ${minutes < 120 ? "hour" : "hours"} ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Connect (or connect again): off to Google's consent screen, back to `returnTo` after
export function GoogleConnectButton({
  returnTo,
  label = "Connect Google Calendar",
  className = "btn",
  disabled = false,
  onError,
}: {
  returnTo: string;
  label?: string;
  className?: string;
  disabled?: boolean;
  onError: (message: string) => void;
}) {
  const [leaving, setLeaving] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={disabled || leaving}
      onClick={() => {
        setLeaving(true);
        startGoogleConnect(returnTo).catch((e) => {
          setLeaving(false);
          onError(errorText(e, "Couldn't connect Google Calendar."));
        });
      }}
    >
      {leaving ? <span className="spinner" /> : <IconCalendar size={16} />}
      {label}
    </button>
  );
}

function GoogleCalendarSync() {
  // undefined while loading, null when not connected
  const [status, setStatus] = useState<GoogleStatus | null | undefined>(undefined);
  const [syncing, setSyncing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Just back from Google's consent screen (pages/GoogleCalendarReturn.tsx), where the first sync started
  const justConnected = Boolean((useLocation().state as { googleConnected?: boolean } | null)?.googleConnected);

  useEffect(() => {
    let live = true;
    const refresh = () => loadGoogleStatus(true).then((s) => live && setStatus(s));
    refresh();
    // The first sync after connecting runs in the background; show when it's done
    const off = onGoogleChanges(refresh);
    const poll = justConnected ? setInterval(refresh, 3000) : undefined;
    const stop = poll ? setTimeout(() => clearInterval(poll), 60_000) : undefined;
    return () => {
      live = false;
      off();
      clearInterval(poll);
      clearTimeout(stop);
    };
  }, [justConnected]);

  async function syncNow() {
    setSyncing(true);
    setError("");
    try {
      await syncGoogleCalendar(true);
    } catch (e) {
      setError(errorText(e, "Couldn't sync."));
    } finally {
      setStatus(await loadGoogleStatus());
      setSyncing(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      await disconnectGoogle();
      setStatus(null);
      setAsking(false);
    } catch (e) {
      setError(errorText(e, "Couldn't disconnect."));
      setAsking(false);
    } finally {
      setBusy(false);
    }
  }

  if (status === undefined) return <p className="muted mt-2 text-sm">Loading…</p>;

  return (
    <div className="mt-1 flex flex-col gap-3">
      {status === null ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="muted max-w-[46ch] text-sm">
            Your Cohort dates show up in Google Calendar, and your Google events show up here as personal dates.
          </p>
          <GoogleConnectButton returnTo="/account" className="btn btn-primary" onError={setError} />
        </div>
      ) : status.needsReconnect ? (
        <>
          <p className="notice notice-warn" role="status">
            <IconAlert />
            <span>
              Google stopped letting Cohort in{status.email && ` to ${status.email}`}, so nothing is syncing. Connect
              again to pick up where it left off.
            </span>
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-quiet" onClick={() => setAsking(true)}>
              Disconnect
            </button>
            <GoogleConnectButton returnTo="/account" label="Connect again" className="btn btn-primary" onError={setError} />
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            <span className="flex items-center gap-1.5 font-semibold">
              <IconCheck size={16} className="text-accent" />
              Synced with {status.email ?? "Google Calendar"}
            </span>
            <span className="muted block" aria-live="polite">
              {syncing || (justConnected && !status.lastSynced)
                ? "Syncing now…"
                : status.lastSynced
                  ? `Last synced ${since(status.lastSynced)}`
                  : "Not synced yet"}
            </span>
          </p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-quiet" onClick={() => setAsking(true)}>
              Disconnect
            </button>
            <button type="button" className="btn" disabled={syncing} onClick={syncNow}>
              {syncing && <span className="spinner" />}
              Sync now
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="notice notice-error" role="alert">
          <IconAlert />
          <span>{error}</span>
        </p>
      )}

      {asking && (
        <ConfirmDialog
          title="Disconnect Google Calendar?"
          confirmLabel="Disconnect"
          busy={busy}
          onConfirm={disconnect}
          onCancel={() => setAsking(false)}
        >
          The Cohort calendar is removed from your Google account. Events that came in from Google stay on your Cohort
          calendar as personal dates.
        </ConfirmDialog>
      )}
    </div>
  );
}

export default GoogleCalendarSync;
