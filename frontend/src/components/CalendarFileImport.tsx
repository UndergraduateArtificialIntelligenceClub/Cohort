// Import from Google Calendar on the Upload page: a small box for students who already keep their dates in
// another calendar. Google Calendar users can connect it, which keeps both calendars in sync from then on
// (components/GoogleCalendarSync.tsx, lib/googleCalendar.ts). Anyone can instead upload a calendar's export
// once, tick the events they want, and those are saved as personal items. Both bring in the same events
// (backend/calendar_rules.py). The file's rules (no duplicates) are in lib/calendarImport.ts and POST /import-calendar.
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import { PICKER_LIMIT, readCalendarFile, isCalendarFile, toPersonal, type CalendarImport } from "../lib/calendarImport";
import { loadGoogleStatus, type GoogleStatus } from "../lib/googleCalendar";
import { PERSONAL_LABEL } from "../lib/courses";
import { saveDeadlines } from "../lib/deadlines";
import { logEvent } from "../lib/metrics";
import { longDate, timeLabel } from "../lib/planner";
import { GoogleConnectButton } from "./GoogleCalendarSync";
import type { SavedSummary } from "./SavedPopup";
import { IconAlert, IconCalendar, IconCheck, IconInfo, IconUpload } from "./Icons";

type Props = {
  disabled: boolean;
};

// Only for a file with more than the backend's 2,000 upcoming events, which nothing can bring in
function tooManyNote(tooMany: number): string {
  return tooMany > 0
    ? ` It has more than 2,000 events coming up, so the last ${tooMany} can't be brought in. Export just the calendar you need instead.`
    : "";
}

function CalendarFileImport({ disabled }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    kind: "error" | "info";
  } | null>(null);
  const [found, setFound] = useState<CalendarImport | null>(null);
  // Events left unticked in the picker, by their place in found.events. Everything starts ticked.
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  // Google Calendar sync: undefined while loading, null when not connected
  const [google, setGoogle] = useState<GoogleStatus | null | undefined>(undefined);

  useEffect(() => {
    loadGoogleStatus().then(setGoogle, () => setGoogle(null));
  }, []);
  const synced = Boolean(google && !google.needsReconnect);

  async function pick(file: File | undefined) {
    if (!file) return;
    if (!isCalendarFile(file)) {
      setMessage({
        text: "That isn't a calendar file. Choose the .zip from Google Calendar, or an .ics file.",
        kind: "error",
      });
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const result = await readCalendarFile(file);
      logEvent("parsed", "calendar", { found: result.events.length });
      if (result.events.length === 0) {
        setMessage({
          text:
            result.already > 0
              ? "Everything coming up in that calendar is already on yours." + tooManyNote(result.tooMany)
              : "That calendar has no one-time events in the next six months.",
          kind: "info",
        });
        return;
      }
      setSkipped(new Set());
      setSaveError("");
      setFound(result);
    } catch (e) {
      logEvent("parse_failed", "calendar");
      const text =
        e instanceof TypeError
          ? "Couldn't reach the server. Is the backend running?"
          : e instanceof Error
            ? e.message
            : "Something went wrong.";
      setMessage({ text, kind: "error" });
    } finally {
      setLoading(false);
    }
  }

  async function save() {
    if (!found) return;
    const chosen = found.events.filter((_, i) => !skipped.has(i)).map(toPersonal);
    if (chosen.length === 0) return;
    setSaving(true);
    setSaveError("");
    try {
      const newIds = await saveDeadlines(chosen);
      logEvent("review_saved", "calendar", {
        found: found.events.length,
        removed: skipped.size,
      });
      // Personal is in courses so the calendar shows it again if the student had hidden it
      const saved: SavedSummary = {
        courses: [PERSONAL_LABEL],
        added: newIds.length,
        newIds,
        note: null,
      };
      navigate("/", { state: { saved } });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Couldn't save them.");
      setSaving(false);
    }
  }

  const count = found ? found.events.length - skipped.size : 0;

  return (
    <section aria-labelledby={`${id}-heading`} className="panel canvas">
      <div className="calendar-import">
        <div className="calendar-import-text">
          <h2 id={`${id}-heading`} className="section-title canvas-title">
            <IconCalendar size={18} className="text-accent" />
            Import from Google Calendar
          </h2>
          <p className="muted canvas-sub">
            {synced ? (
              <>
                Synced with {google?.email ?? "Google Calendar"}.{" "}
                <Link to="/account" className="text-accent">
                  Manage
                </Link>
              </>
            ) : (
              "Already keep your dates there? Connect it to keep both in sync, or upload its export once."
            )}
          </p>
        </div>
        <input
          ref={input}
          type="file"
          accept=".ics,.zip,text/calendar,application/zip"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            // So choosing the same file again still counts as a change
            e.target.value = "";
          }}
        />
        <div className="calendar-import-actions">
          {!synced && (
            <GoogleConnectButton
              returnTo="/upload"
              label={google?.needsReconnect ? "Connect again" : "Connect"}
              className="btn btn-primary"
              disabled={disabled || loading || google === undefined}
              onError={(text) => setMessage({ text, kind: "error" })}
            />
          )}
          <button type="button" className="btn" disabled={disabled || loading} onClick={() => input.current?.click()}>
            {loading ? (
              <>
                <span className="spinner" /> Reading
              </>
            ) : (
              <>
                <IconUpload size={16} /> {synced ? "Upload another calendar" : "Choose file"}
              </>
            )}
          </button>
        </div>
      </div>

      {message && (
        <div className={`notice ${message.kind === "error" ? "notice-error" : "notice-info"}`} role="status">
          {message.kind === "error" ? <IconAlert /> : <IconInfo />}
          <span>{message.text}</span>
        </div>
      )}

      <details className="canvas-help">
        <summary>How do I export it?</summary>
        <ol>
          <li>Open Google Calendar on a computer (the phone app can't export).</li>
          <li>Click the gear, then Settings, then Import &amp; export.</li>
          <li>Click Export and choose the .zip file it downloads here.</li>
        </ol>
        <p className="muted">
          Apple Calendar and Outlook work too: export an .ics file. Only one-time events in the next six months come in,
          as personal dates, and you pick which. Repeating events like classes are left out. The file is read once and
          never kept.
        </p>
      </details>

      {/* At the end of <body>, like Sheet: inside a panel, "position: fixed" can be measured from the panel */}
      {found &&
        createPortal(
          <div className="overlay">
            <div role="dialog" aria-modal="true" aria-labelledby={`${id}-pick`} className="modal">
              <div className="modal-head mb-1">
                <h2 id={`${id}-pick`} className="modal-title">
                  From your calendar
                </h2>
              </div>
              <p className="muted text-sm mb-3">
                These are added as personal dates. Untick anything you don't need here.
                {found.already > 0 &&
                  ` ${found.already} already on your calendar ${found.already === 1 ? "is" : "are"} left out.`}
                {found.next > 0 &&
                  ` These are the soonest ${PICKER_LIMIT}. Add them, then choose the file again for the other ${found.next}.`}
                {tooManyNote(found.tooMany)}
              </p>
              <button
                type="button"
                className="btn btn-quiet btn-sm mb-2"
                onClick={() => setSkipped(skipped.size === 0 ? new Set(found.events.map((_, i) => i)) : new Set())}
              >
                {skipped.size === 0 ? "Untick all" : "Tick all"}
              </button>
              <ul className="review-list">
                {found.events.map((e, i) => (
                  <li key={i} className={`review-row${skipped.has(i) ? " is-removed" : ""}`}>
                    <label className="calendar-import-row">
                      <input
                        type="checkbox"
                        checked={!skipped.has(i)}
                        onChange={() => {
                          const next = new Set(skipped);
                          if (next.has(i)) next.delete(i);
                          else next.add(i);
                          setSkipped(next);
                        }}
                      />
                      <span className="review-row-main">
                        <span className="review-row-title">{e.title}</span>
                        <span className="review-row-meta">
                          {longDate(e.date)}
                          {e.time && ` · ${timeLabel(e.time)}`}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>

              {saveError && <p className="notice notice-error mt-4">{saveError}</p>}

              <div className="modal-actions">
                <span className="flex-1" />
                <button type="button" className="btn" disabled={saving} onClick={() => setFound(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" disabled={count === 0 || saving} onClick={save}>
                  {saving ? <span className="spinner" /> : <IconCheck />}
                  {count === 0 ? "Nothing to add" : `Add ${count} to calendar`}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}

export default CalendarFileImport;
