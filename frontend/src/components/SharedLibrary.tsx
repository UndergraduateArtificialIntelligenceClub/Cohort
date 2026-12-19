import { useEffect, useState } from "react";
import { supabaseConfigured } from "../lib/supabase";
import { loadMyCourses } from "../lib/deadlines";
import {
  cachedLibrary,
  dismissReport,
  libraryIsFresh,
  loadLibrary,
  loadReports,
  rememberLibrary,
  reportMistake,
  searchLibrary,
  stopSharing,
  type MistakeReport,
  type SharedSyllabus,
  upcomingCount,
} from "../lib/library";
import { useIsPhone } from "../lib/useIsPhone";
import ConfirmDialog from "./ConfirmDialog";
import { IconCheck, IconChevronRight, IconPlus, IconSearch, IconShare, IconTrash, IconUsers } from "./Icons";
import { shareCourse } from "../lib/courseLink";

// Course library search on the upload page: issue #66
// Find a syllabus a classmate already parsed and review its deadlines instead of uploading your own.
// Courses already on your calendar from a syllabus, the library or Canvas show "Added" instead of "Use". Dates you
// typed in yourself don't count. Delete a course's deadlines and "Use" comes back.
type Props = {
  disabled: boolean;
  onUse: (syllabus: SharedSyllabus) => void;
};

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
  // null until the first search comes back. The Upload page waits for the opening list before drawing, so it's
  // usually here already (lib/library.ts).
  const [results, setResults] = useState<SharedSyllabus[] | null>(() => cachedLibrary()?.results ?? null);
  const [reports, setReports] = useState<MistakeReport[]>(() => cachedLibrary()?.reports ?? []);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  // The entry whose report form is open, and what's typed in it
  const [reporting, setReporting] = useState<string | null>(null);
  const [reportText, setReportText] = useState("");
  const [busy, setBusy] = useState(false);
  // The entry being asked about before it's removed (#42): classmates use it, and it can't be undone
  const [stopping, setStopping] = useState<SharedSyllabus | null>(null);
  // The entry whose link was just copied (computers have no share sheet): its button shows a tick
  const [linkCopied, setLinkCopied] = useState<string | null>(null);
  // Phones: one row that folds away when tapped. Open when the page opens, since checking whether a classmate
  // already added your course is the quickest way to get its deadlines.
  const isPhone = useIsPhone();
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!supabaseConfigured) return;
    // If this fails, every course just shows "Use"; saving still skips deadlines you already have
    loadMyCourses().then(setMyCourses).catch(console.error);
  }, []);

  // Search as you type, after a short pause. The opening list (nothing typed) comes from lib/library.ts at once,
  // and isn't fetched again if the Upload page only just did.
  useEffect(() => {
    if (!supabaseConfigured) return;
    const cleared = !query.trim();
    let stale = false;
    const timer = setTimeout(
      async () => {
        try {
          let found: SharedSyllabus[];
          let foundReports: MistakeReport[];
          if (cleared && reload === 0) {
            const fresh = libraryIsFresh() ? cachedLibrary() : null;
            ({ results: found, reports: foundReports } = fresh ?? (await loadLibrary()));
          } else {
            found = await searchLibrary(query);
            foundReports = await loadReports(found.map((s) => s.id));
            if (cleared) rememberLibrary({ results: found, reports: foundReports });
          }
          if (stale) return;
          setResults(found);
          setReports(foundReports);
          setError("");
        } catch (e) {
          if (stale) return;
          setResults([]);
          setError(e instanceof Error ? e.message : "Couldn't search the course library.");
        }
      },
      cleared ? 0 : 250,
    );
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
      setError(e instanceof Error ? e.message : "Something went wrong.");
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

  // No login (Supabase not set up locally) or nothing shared yet: don't show an empty box. While the list is still
  // loading, an invisible marker tells the guided tour (components/Tour.tsx) to wait for this box before deciding it isn't there.
  if (!supabaseConfigured) return null;
  if (results === null) return <span data-tour-loading hidden />;
  if (results.length === 0 && !query && !error) return null;

  // Never fold away classmates' reports on something you shared
  const reportsOnMine = results.some((s) => s.mine && reports.some((r) => r.syllabus_id === s.id));
  const expanded = !isPhone || open || reportsOnMine;

  return (
    <section aria-labelledby="library-heading" className="panel shared min-w-0" data-tour="upload-library">
      {isPhone ? (
        <button
          type="button"
          className="shared-toggle"
          aria-expanded={expanded}
          onClick={() => setOpen(!open)}
          disabled={reportsOnMine}
        >
          <IconUsers size={20} className="text-accent" />
          <span className="flex-1">
            <span id="library-heading" className="section-title block">
              Shared by classmates
            </span>
            <span className="muted block">Someone in your course may have added it already</span>
          </span>
          <IconChevronRight size={20} className={`text-ink-2 transition-transform ${expanded ? "rotate-90" : ""}`} />
        </button>
      ) : (
        <div className="section-head">
          <div>
            <h2 id="library-heading" className="section-title">
              Shared by classmates
            </h2>
            <p className="muted">
              If a classmate already added your course, use their deadlines and review them before saving.
            </p>
          </div>
        </div>
      )}

      {expanded && (
        <>
        <div className="input-wrap">
          <IconSearch />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Course or instructor, e.g. CMPUT 174"
            aria-label="Search the course library"
            className="input has-icon"
          />
        </div>

        {error && <p className="notice notice-error">{error}</p>}

        {results.length === 0 && query.trim() && !error && (
          <p className="muted">
            No one has shared “{query.trim()}” yet. Upload it below to be the first.
          </p>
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
                    <p className="row-meta">
                      {s.deadlines.length} {s.deadlines.length === 1 ? "deadline" : "deadlines"}
                      {left < s.deadlines.length && ` · ${left} left`} · used by{" "}
                      {s.use_count}{" "}
                      {s.use_count === 1 ? "classmate" : "classmates"} · updated {ago(s.updated_at)}
                      {mine && " · shared by you"}
                    </p>
                  </div>
                  {mine ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setStopping(s)}
                      className="icon-btn"
                      aria-label={`Stop sharing ${s.course}`}
                      title="Stop sharing"
                    >
                      <IconTrash />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setReporting(reporting === s.id ? null : s.id);
                        setReportText(myReport?.message ?? "");
                      }}
                      className="btn btn-quiet btn-sm"
                    >
                      {myReport ? "Edit report" : "Report a mistake"}
                    </button>
                  )}
                  {/* The course's link (lib/courseLink.ts), to drop in the class group chat */}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Send ${s.course}'s link to your class`}
                    title="Send to your class"
                    onClick={() =>
                      shareCourse(s.course)
                        .then((how) => how === "copied" && setLinkCopied(s.id))
                        .catch((e: Error) => setError(e.message))
                    }
                  >
                    {linkCopied === s.id ? <IconCheck /> : <IconShare />}
                  </button>
                  {added ? (
                    <button type="button" disabled className="btn btn-sm" title="Already on your calendar">
                      <IconCheck size={14} /> Added
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={disabled || busy}
                      onClick={() => onUse(s)}
                      className="btn btn-sm"
                    >
                      <IconPlus size={14} /> Use
                    </button>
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
                    <label className="field">
                      <span className="field-label">
                        What's wrong? The person who shared it will see this, but not your name.
                      </span>
                      <textarea
                        value={reportText}
                        onChange={(e) => setReportText(e.target.value)}
                        maxLength={1000}
                        placeholder="e.g. Midterm is Oct 22, not Oct 15"
                        className="input h-20"
                      />
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={busy || !reportText.trim()}
                        className="btn btn-primary btn-sm"
                      >
                        Send report
                      </button>
                      {myReport && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => act(async () => {
                            await dismissReport(myReport.id);
                            setReporting(null);
                          })}
                          className="btn btn-quiet btn-sm btn-danger-text"
                        >
                          Withdraw report
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setReporting(null)}
                        className="btn btn-quiet btn-sm"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {onMine.length > 0 && (
                  <div className="notice flex-col">
                    <p className="font-medium">
                      Classmates reported {onMine.length === 1 ? "a mistake" : `${onMine.length} mistakes`}. Fix it by
                      uploading the syllabus again, then dismiss.
                    </p>
                    <ul className="mt-2 flex flex-col gap-2">
                      {onMine.map((r) => (
                        <li key={r.id} className="flex items-start gap-2">
                          <span className="flex-1">“{r.message}” <span className="text-ink-3">({ago(r.created_at)})</span></span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => act(() => dismissReport(r.id))}
                            className="btn btn-quiet btn-sm"
                          >
                            Dismiss
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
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
