// Import from Canvas panel on the Upload page (#62). Brings in every upcoming due date from all of a
// student's courses at once, then hands them to the same review popup a syllabus upload uses.
import { useId, useState, type FormEvent } from "react";
import { failureMessage } from "../lib/apiErrors";
import { importCanvas } from "../lib/canvas";
import { logEvent } from "../lib/metrics";
import type { Deadline } from "../types";
import { IconAlert, IconArrowRight, IconCalendar, IconChevronRight, IconInfo } from "./Icons";
import { Button, Input, Notice } from "./ui";

type Props = {
  disabled: boolean;
  // Tells the Upload page an import is running, so it doesn't start a syllabus read alongside it
  onLoadingChange: (loading: boolean) => void;
  onImported: (deadlines: Deadline[]) => void;
};

function CanvasImport({ disabled, onLoadingChange, onImported }: Props) {
  const id = useId();
  const [url, setUrl] = useState("");
  const [loading, setLoadingState] = useState(false);
  function setLoading(next: boolean) {
    setLoadingState(next);
    onLoadingChange(next);
  }
  const [message, setMessage] = useState<{ text: string; kind: "error" | "info" } | null>(null);
  // Most people import from Canvas once a term, so it stays one tap away instead of always open
  const [open, setOpen] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setLoading(true);
    setMessage(null);
    try {
      const deadlines = await importCanvas(url);
      logEvent("parsed", "canvas", { found: deadlines.length });
      if (deadlines.length === 0) {
        setMessage({ text: "Nothing coming up in your Canvas calendar right now.", kind: "info" });
        return;
      }
      // Don't keep the private link on screen once it's been used
      setUrl("");
      onImported(deadlines);
    } catch (err) {
      logEvent("parse_failed", "canvas");
      console.error(err);
      setMessage({ text: failureMessage(err), kind: "error" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} className={`panel canvas${open ? " is-open" : ""}`}>
      <h2 id={`${id}-heading`} className="section-title">
        <button
          type="button"
          className="canvas-toggle"
          aria-expanded={open}
          aria-controls={open ? `${id}-body` : undefined}
          onClick={() => setOpen(!open)}
        >
          <IconCalendar size={18} className="text-accent-icon" />
          <span className="flex-1">Import from Canvas</span>
          <IconChevronRight size={18} className={`text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
      </h2>

      {open && (
        <div id={`${id}-body`} className="canvas-body">
          <p className="muted canvas-sub">
            Paste your Canvas calendar feed link to bring in the upcoming due dates from all your courses at once.
          </p>

          <form onSubmit={handleSubmit} className="canvas-form">
            <label htmlFor={`${id}-url`} className="sr-only">
              Canvas calendar feed link
            </label>
            <Input
              id={`${id}-url`}
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://canvas.ualberta.ca/feeds/calendars/..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              autoFocus
            />
            <Button type="submit" disabled={disabled || !url.trim()} loading={loading}>
              {loading ? (
                "Importing"
              ) : (
                <>
                  Import <IconArrowRight />
                </>
              )}
            </Button>
          </form>

          {message && (
            <Notice tone={message.kind} role="status">
              {message.kind === "error" ? <IconAlert /> : <IconInfo />}
              <span>{message.text}</span>
            </Notice>
          )}

          <details className="canvas-help">
            <summary>Where do I find my link?</summary>
            <ol>
              <li>Open Canvas in a browser (the Canvas app doesn't show the link) and go to Calendar.</li>
              <li>Click Calendar Feed, under the list of calendars.</li>
              <li>Copy the link and paste it here.</li>
            </ol>
            <p className="muted">
              The link is private to you, so it's only used for this import and never saved. Canvas imports stay on
              your own calendar and aren't added to the course library.
            </p>
          </details>
        </div>
      )}
    </section>
  );
}

export default CanvasImport;
