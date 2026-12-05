import { useEffect, useState } from "react";
import { supabaseConfigured } from "../lib/supabase";
import { loadMyCourses } from "../lib/deadlines";
import {
  dismissReport,
  loadReports,
  reportMistake,
  searchLibrary,
  stopSharing,
  type MistakeReport,
  type SharedSyllabus,
  upcomingCount,
} from "../lib/library";
import { IconAlert, IconCheck, IconChevronRight, IconFlag, IconHistory, IconListChecks, IconPlus, IconSearch, IconTrash, IconUpload, IconUser, IconUsers } from "./Icons";
import { fixFor } from "../lib/errors";
import { Button, Field, IconButton, Input, Notice, StateRow, Textarea } from "./ui";
import ConfirmDialog from "./ConfirmDialog";

// Course library search on the upload page: issue #66
// Find a syllabus a classmate already parsed and review its deadlines instead of uploading your own.
// Courses already on your calendar from a syllabus, the library or Canvas show "Added" instead of "Use". Dates you
// typed in yourself don't count. Delete a course's deadlines and "Use" comes back.
type Props = {
  disabled: boolean;
  onUse: (syllabus: SharedSyllabus) => void;
};

// A library call that failed, in words a student can act on. lib/library.ts says what failed before a colon
// ("Couldn't stop sharing: <Supabase's message>"); Supabase's part ("TypeError: Failed to fetch", a Postgres error)
// means nothing to them, so it's swapped for what to do. A message with no colon is already for people ("Say
// what's wrong first.").
function errorText(e: unknown) {
  const message = e instanceof Error ? e.message : "";
  const cut = message.indexOf(": ");
  if (cut === -1 && message) return message;
  console.error(e);
  const what = cut === -1 ? "That didn't work." : `${message.slice(0, cut)}.`;
  return `${what} ${fixFor(e)}`;
}

// "today", "yesterday", "5 days ago"
function ago(timestamp: string) {
  const days = Math.floor((Date.now() - new Date(timestamp).getTime()) / (24 * 60 * 60 * 1000));
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

function SharedLibrary({ disabled, onUse }: Props) {
  // Courses already on the user's calendar (normalized, like shared courses)
  const [myCourses, setMyCourses] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  // null until the first search comes back
  const [results, setResults] = useState<SharedSyllabus[] | null>(null);
  const [reports, setReports] = useState<MistakeReport[]>([]);
  const [error, setError] = useState("");
  // The search itself failed (not a Use, report or stop sharing), so Try again runs it again
  const [searchFailed, setSearchFailed] = useState(false);
  const [reload, setReload] = useState(0);
  // The entry whose report form is open, and what's typed in it
  const [reporting, setReporting] = useState<string | null>(null);
  const [reportText, setReportText] = useState("");
  const [busy, setBusy] = useState(false);
  // The entry being asked about before it's removed (#42): classmates use it, and it can't be undone
  const [stopping, setStopping] = useState<SharedSyllabus | null>(null);
  // Phones: folded into one row until tapped, so the upload button is the first thing you see
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!supabaseConfigured) return;
    // If this fails, every course just shows "Use"; saving still skips deadlines you already have
    loadMyCourses().then(setMyCourses).catch(console.error);
  }, []);

  // Search as you type, after a short pause
  useEffect(() => {
    if (!supabaseConfigured) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const found = await searchLibrary(query);
        const foundReports = await loadReports(found.map((s) => s.id));
        if (stale) return;
        setResults(found);
        setReports(foundReports);
        setError("");
        setSearchFailed(false);
      } catch (e) {
        if (stale) return;
        setResults([]);
        setError(errorText(e));
        setSearchFailed(true);
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, reload]);

  // Runs a library action, then refreshes the list
  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      setReload((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function sendReport(syllabusId: string) {
    await act(async () => {
      await reportMistake(syllabusId, reportText);
      setReporting(null);
      setReportText("");
    });
  }

  // No login (Supabase not set up locally) or nothing shared yet: don't show an empty box
  if (!supabaseConfigured || results === null) return null;
  if (results.length === 0 && !query && !error) return null;

  // Never fold away classmates' reports on something you shared
  const reportsOnMine = results.some((s) => s.mine && reports.some((r) => r.syllabus_id === s.id));
  // Folded to one row until tapped (on every screen size), so the upload area stays the one thing to look at
  const expanded = open || reportsOnMine;

  return (
    <section aria-labelledby="library-heading" className="panel shared">
      <button
        type="button"
        className="shared-toggle"
        aria-expanded={expanded}
        onClick={() => setOpen(!open)}
        disabled={reportsOnMine}
      >
        <IconUsers size={18} className="text-accent-icon" />
        <span className="flex-1">
          <span id="library-heading" className="section-title block">
            Shared by classmates
          </span>
          <span className="muted block">Someone in your course may have added it already</span>
        </span>
        <IconChevronRight size={18} className={`text-ink-3 transition-transform ${expanded ? "rotate-90" : ""}`} />
      </button>

      {expanded && (
        <>
        <div className="input-wrap">
          <IconSearch />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Course or instructor, e.g. CMPUT 174"
            aria-label="Search the course library"
            className="has-icon"
          />
        </div>

        {error && (
          <Notice
            tone="error"
            role="alert"
            icon={<IconAlert size={18} />}
            action={
              searchFailed && (
                <Button size="sm" onClick={() => setReload((n) => n + 1)}>
                  Try again
                </Button>
              )
            }
          >
            {error}
          </Notice>
        )}

        {/* Nobody's shared it: the upload on this page is how it gets here, for them and everyone after */}
        {results.length === 0 && query.trim() && !error && (
          <StateRow
            quiet
            role="status"
            icon={<IconUpload size={16} />}
            title={`“${query.trim()}” isn't shared yet`}
            text="Upload yours and classmates can use it too."
          />
        )}

        <ul className="rows">
          {results.map((s) => {
            const mine = s.mine;
            const added = myCourses.has(s.course);
            const myReport = reports.find((r) => r.syllabus_id === s.id && r.mine);
            // Reports from classmates on your own entry
            const onMine = mine ? reports.filter((r) => r.syllabus_id === s.id) : [];
            // Only said when some have passed; "12 deadlines · 12 left" would just repeat the number
            const left = upcomingCount(s.deadlines);
            return (
              <li key={s.id} className="row shared-row flex-col items-stretch">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="row-text">
                    <p className="row-title">
                      {s.course}
                      {s.instructor && <span className="font-normal text-ink-2"> · {s.instructor}</span>}
                    </p>
                    {/* Each fact is an icon and a number; the words are there for screen readers and on hover */}
                    <p className="row-meta shared-facts">
                      <span title={left < s.deadlines.length ? `Deadlines, ${left} left` : "Deadlines"}>
                        <IconListChecks size={14} />
                        {s.deadlines.length}
                        <span className="sr-only"> {s.deadlines.length === 1 ? "deadline" : "deadlines"},</span>
                        {left < s.deadlines.length && (
                          <>
                            {" "}
                            · {left} left<span className="sr-only">,</span>
                          </>
                        )}
                      </span>
                      <span title="Classmates using it">
                        <IconUsers size={14} />
                        <span className="sr-only">used by </span>
                        {s.use_count}
                        <span className="sr-only"> {s.use_count === 1 ? "classmate" : "classmates"},</span>
                      </span>
                      <span title="Last updated">
                        <IconHistory size={14} />
                        <span className="sr-only">updated </span>
                        {ago(s.updated_at)}
                      </span>
                      {mine && (
                        <span title="Shared by you">
                          <IconUser size={14} />
                          You<span className="sr-only"> shared this</span>
                        </span>
                      )}
                    </p>
                  </div>
                  {mine ? (
                    <IconButton
                      label={`Stop sharing ${s.course}`}
                      title="Stop sharing"
                      disabled={busy}
                      onClick={() => setStopping(s)}
                    >
                      <IconTrash />
                    </IconButton>
                  ) : (
                    <IconButton
                      label={myReport ? `Edit your report on ${s.course}` : `Report a mistake in ${s.course}`}
                      title={myReport ? "Edit report" : "Report a mistake"}
                      className={`shared-report${myReport ? " is-on" : ""}`}
                      aria-expanded={reporting === s.id}
                      disabled={busy}
                      onClick={() => {
                        setReporting(reporting === s.id ? null : s.id);
                        setReportText(myReport?.message ?? "");
                      }}
                    >
                      <IconFlag />
                    </IconButton>
                  )}
                  {added ? (
                    <Button size="sm" icon={<IconCheck size={14} />} disabled title="Already on your calendar">
                      Added
                    </Button>
                  ) : (
                    <Button size="sm" icon={<IconPlus size={14} />} disabled={disabled || busy} onClick={() => onUse(s)}>
                      Use
                    </Button>
                  )}
                </div>

                {reporting === s.id && (
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      sendReport(s.id);
                    }}
                  >
                    <Field label="What's wrong? The person who shared it will see this, but not your name.">
                      <Textarea
                        value={reportText}
                        onChange={(e) => setReportText(e.target.value)}
                        maxLength={1000}
                        placeholder="e.g. Midterm is Oct 22, not Oct 15"
                        className="h-20"
                      />
                    </Field>
                    <div className="flex gap-2">
                      <Button type="submit" variant="primary" size="sm" disabled={busy || !reportText.trim()}>
                        Send report
                      </Button>
                      {myReport && (
                        <Button
                          variant="quiet-danger"
                          size="sm"
                          disabled={busy}
                          onClick={() => act(async () => {
                            await dismissReport(myReport.id);
                            setReporting(null);
                          })}
                        >
                          Withdraw report
                        </Button>
                      )}
                      <Button variant="quiet" size="sm" onClick={() => setReporting(null)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}

                {onMine.length > 0 && (
                  <Notice className="flex-col">
                    <p className="font-medium">
                      Classmates reported {onMine.length === 1 ? "a mistake" : `${onMine.length} mistakes`}. Fix it by
                      uploading the syllabus again, then dismiss.
                    </p>
                    <ul className="mt-2 flex flex-col gap-2">
                      {onMine.map((r) => (
                        <li key={r.id} className="flex items-start gap-2">
                          <span className="flex-1">“{r.message}” <span className="text-ink-3">({ago(r.created_at)})</span></span>
                          <Button variant="quiet" size="sm" disabled={busy} onClick={() => act(() => dismissReport(r.id))}>
                            Dismiss
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </Notice>
                )}
              </li>
            );
          })}
        </ul>
        </>
      )}

      {stopping && (
        <ConfirmDialog
          title={`Stop sharing ${stopping.course}?`}
          confirmLabel="Stop sharing"
          danger
          busy={busy}
          onCancel={() => setStopping(null)}
          onConfirm={async () => {
            await act(() => stopSharing(stopping.id));
            setStopping(null);
          }}
        >
          {/* Removing the entry also removes the links behind "classmates moved this" (deadline_links cascades) */}
          {stopping.use_count > 0
            ? `${stopping.use_count} ${stopping.use_count === 1 ? "classmate uses" : "classmates use"} it. They keep its deadlines, but won't hear when classmates move a date, and no one else can find it here.`
            : "Classmates won't be able to find it here anymore."}{" "}
          Your calendar doesn't change. This can't be undone.
        </ConfirmDialog>
      )}
    </section>
  );
}

export default SharedLibrary;
