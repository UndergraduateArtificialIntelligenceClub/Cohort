// Import from Google Calendar on the Upload page: a small box for students who already keep their dates in
// another calendar. They upload its export, tick the events they want, and those are saved as personal items.
// The rules (which events, no duplicates) are in lib/calendarImport.ts and POST /import-calendar.
// A calendar file dropped on the main upload area is handed here too, through ref (see Upload.tsx).
import { useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useNavigate } from "react-router";
import { failureMessage } from "../lib/apiErrors";
import { PICKER_LIMIT, readCalendarFile, isCalendarFile, toPersonal, type CalendarImport } from "../lib/calendarImport";
import { PERSONAL_LABEL } from "../lib/courses";
import { saveDeadlines } from "../lib/deadlines";
import { logEvent } from "../lib/metrics";
import { longDate, timeLabel } from "../lib/planner";
import type { SavedSummary } from "./SavedPopup";
import { IconAlert, IconCalendar, IconCheck, IconChevronRight, IconInfo, IconUpload } from "./Icons";
import { Button, FieldError, Notice, Sheet } from "./ui";

export type CalendarFileImportHandle = {
  pick: (file: File) => void;
};

type Props = {
  disabled: boolean;
  ref?: Ref<CalendarFileImportHandle>;
};

// Only for a file with more than the backend's 2,000 upcoming events, which nothing can bring in
function tooManyNote(tooMany: number): string {
  return tooMany > 0
    ? ` It has more than 2,000 events coming up, so the last ${tooMany} can't be brought in. Export just the calendar you need instead.`
    : "";
}

function CalendarFileImport({ disabled, ref }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const section = useRef<HTMLElement>(null);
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
  // Like Import from Canvas: folded to one quiet row, since most people use it once
  const [open, setOpen] = useState(false);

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
      setMessage({ text: failureMessage(e), kind: "error" });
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

  // Dropped on the upload area above: open this box and bring it into view so its spinner and any message can be
  // seen
  useImperativeHandle(ref, () => ({
    pick(file: File) {
      setOpen(true);
      section.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      pick(file);
    },
  }));

  const count = found ? found.events.length - skipped.size : 0;

  return (
    <section ref={section} aria-labelledby={`${id}-heading`} className={`panel canvas${open ? " is-open" : ""}`}>
      <h2 id={`${id}-heading`} className="section-title">
        <button
          type="button"
          className="canvas-toggle"
          aria-expanded={open}
          aria-controls={open ? `${id}-body` : undefined}
          onClick={() => setOpen(!open)}
        >
          <IconCalendar size={18} className="text-accent-icon" />
          <span className="flex-1">Import from Google Calendar</span>
          <IconChevronRight size={18} className={`text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
      </h2>

      {open && (
        <div id={`${id}-body`} className="canvas-body">
          <div className="calendar-import">
            <p className="muted canvas-sub">
              Already keep your dates there? Upload your calendar's export to bring in what's coming up.
            </p>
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
            <Button
              icon={loading ? undefined : <IconUpload size={16} />}
              disabled={disabled}
              loading={loading}
              onClick={() => input.current?.click()}
            >
              {loading ? "Reading" : "Choose file"}
            </Button>
          </div>

          {message && (
            <Notice tone={message.kind} role="status">
              {message.kind === "error" ? <IconAlert /> : <IconInfo />}
              <span>{message.text}</span>
            </Notice>
          )}

          <details className="canvas-help">
            <summary>How do I export it?</summary>
            <ol>
              <li>Open Google Calendar on a computer (the phone app can't export).</li>
              <li>Click the gear, then Settings, then Import &amp; export.</li>
              <li>Click Export and choose the .zip file it downloads here.</li>
            </ol>
            <p className="muted">
              Apple Calendar and Outlook work too: export an .ics file. Only one-time events in the next six months come
              in, as personal dates, and you pick which. Repeating events like classes are left out. The file is read
              once and never kept.
            </p>
          </details>
        </div>
      )}

      {found && (
        <Sheet title="From your calendar" onClose={saving ? () => {} : () => setFound(null)}>
          <p className="muted mb-3 text-sm">
            These are added as personal dates. Untick anything you don't need here.
            {found.already > 0 &&
              ` ${found.already} already on your calendar ${found.already === 1 ? "is" : "are"} left out.`}
            {found.next > 0 &&
              ` These are the soonest ${PICKER_LIMIT}. Add them, then choose the file again for the other ${found.next}.`}
            {tooManyNote(found.tooMany)}
          </p>
          <Button
            variant="quiet"
            size="sm"
            className="mb-2"
            onClick={() => setSkipped(skipped.size === 0 ? new Set(found.events.map((_, i) => i)) : new Set())}
          >
            {skipped.size === 0 ? "Untick all" : "Tick all"}
          </Button>
          <ul className="calendar-import-list">
            {found.events.map((e, i) => (
              <li key={i}>
                <label className="option">
                  <input
                    type="checkbox"
                    checked={!skipped.has(i)}
                    disabled={saving}
                    onChange={() => {
                      const next = new Set(skipped);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      setSkipped(next);
                    }}
                  />
                  <span>
                    <span className="option-label">{e.title}</span>
                    <span className="muted">
                      {longDate(e.date)}
                      {e.time && ` · ${timeLabel(e.time)}`}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>

          {saveError && <FieldError className="mt-3">{saveError}</FieldError>}

          <div className="modal-actions">
            <span className="flex-1" />
            <Button variant="quiet" disabled={saving} onClick={() => setFound(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              icon={saving ? undefined : <IconCheck />}
              loading={saving}
              disabled={count === 0}
              onClick={save}
            >
              {count === 0 ? "Nothing to add" : `Add ${count} to calendar`}
            </Button>
          </div>
        </Sheet>
      )}
    </section>
  );
}

export default CalendarFileImport;
