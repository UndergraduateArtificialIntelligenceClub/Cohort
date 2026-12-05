// Google Calendar sync: once connected, Cohort's dates are copied into a "Cohort" calendar in the student's
// Google account, and the one-time events in their own Google calendars come in as personal dates. The backend
// does the syncing and keeps Google's key (backend/google_calendar.py has every rule); the app only says when.
// It syncs when the calendar opens and a few seconds after a date is changed here. With no backend running or
// nothing connected, all of this quietly does nothing.
// For calendars that aren't Google, or for anyone who'd rather not connect, the upload-a-file import
// (lib/calendarImport.ts, #160) is still there.
import { API } from "./config";
import { authHeaders, supabase } from "./supabase";

export type GoogleStatus = {
  email: string | null;
  lastSynced: string | null; // ISO timestamp, null before the first sync
  needsReconnect: boolean; // Google stopped accepting Cohort's key: they removed access, or changed password
};

// Where to come back to after Google's consent screen, kept for the trip there and back in this tab
const RETURN_KEY = "cohort-google-return";

// Known status for this page load, so opening the calendar doesn't ask the database every time
let status: Promise<GoogleStatus | null> | null = null;

// null when not connected. Also null when the migration hasn't been run yet, so the app works without it.
export function loadGoogleStatus(fresh = false): Promise<GoogleStatus | null> {
  if (!status || fresh) {
    status = Promise.resolve(supabase.rpc("google_calendar_status")).then(({ data, error }) => {
      // A failed lookup (offline for a moment) isn't kept, so the next one asks again
      if (error) status = null;
      const row = !error && Array.isArray(data) ? data[0] : null;
      return row
        ? { email: row.google_email, lastSynced: row.last_synced_at, needsReconnect: row.needs_reconnect }
        : null;
    });
  }
  return status;
}

async function post(path: string, body?: unknown, method = "POST"): Promise<Response> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(await authHeaders()), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res;
}

// Off to Google's consent screen. It sends the student back to /google-calendar (pages/GoogleCalendarReturn.tsx),
// which finishes connecting and then returns to `returnTo`.
export async function startGoogleConnect(returnTo: string): Promise<void> {
  const res = await post("/google-calendar/start", { origin: window.location.origin });
  const { url } = (await res.json()) as { url: string };
  try {
    sessionStorage.setItem(RETURN_KEY, returnTo);
  } catch {
    // Storage is blocked: they come back to Manage account instead
  }
  window.location.assign(url);
}

// Google sent the student back with a code. Returns where to go next.
export async function finishGoogleConnect(code: string, state: string): Promise<string> {
  await post("/google-calendar/connect", { origin: window.location.origin, code, state });
  status = null;
  let returnTo = "/account";
  try {
    returnTo = sessionStorage.getItem(RETURN_KEY) || returnTo;
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    // Storage is blocked: Manage account it is
  }
  return returnTo;
}

export async function disconnectGoogle(): Promise<void> {
  await post("/google-calendar", undefined, "DELETE");
  status = Promise.resolve(null);
}

// The calendar reloads when a sync changed something here (components can listen with onGoogleChanges)
const listeners = new Set<() => void>();
export function onGoogleChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let lastSync = 0;
let running: Promise<number> | null = null;
// A change was made while a sync was running, which may have read the dates before it: sync once more after
let again = false;
let busyTries = 0;

// Sync both ways. Resolves to how many dates changed here (0 when not connected or synced a moment ago).
// Opening the calendar asks at most once a minute; `now` is for Sync now and right after a change.
export function syncGoogleCalendar(now = false): Promise<number> {
  if (running) {
    if (now) again = true;
    return running;
  }
  if (!now && Date.now() - lastSync < 60_000) return Promise.resolve(0);
  running = (async () => {
    try {
      const known = await loadGoogleStatus();
      if (!known || known.needsReconnect) return 0;
      lastSync = Date.now();
      try {
        const res = await post("/google-calendar/sync");
        const { changed_here, busy } = (await res.json()) as { changed_here: number; sent: number; busy?: boolean };
        // Another tab or device was syncing: this change still needs copying, so try again shortly, a few
        // times at most (a sync that crashed holds on for ten minutes; the next calendar open picks it up)
        busyTries = busy ? busyTries + 1 : 0;
        if (busy && busyTries <= 3) queueGoogleSync();
        if (changed_here > 0) listeners.forEach((listener) => listener());
        return changed_here;
      } finally {
        // The time it last synced changed, or Google stopped accepting the key (a 409)
        await loadGoogleStatus(true);
      }
    } finally {
      running = null;
      if (again) {
        again = false;
        queueGoogleSync();
      }
    }
  })();
  return running;
}

// After the student changes a date: copy it to Google a few seconds later, once for a burst of changes
// (ticking off several in a row, dragging one around)
let queued: ReturnType<typeof setTimeout> | undefined;
export function queueGoogleSync(): void {
  clearTimeout(queued);
  queued = setTimeout(() => {
    syncGoogleCalendar(true).catch(() => {
      // Tried again the next time the calendar opens
    });
  }, 4000);
}

// FastAPI sends errors as { "detail": "..." }
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {
    // the body wasn't JSON, so fall through to the generic message
  }
  return `Server error (${res.status})`;
}
