// Upload page UI: issue #28
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import CalendarFileImport, { type CalendarFileImportHandle } from "../components/CalendarFileImport";
import CanvasImport from "../components/CanvasImport";
import ReviewPopup from "../components/ReviewPopup";
import type { SavedSummary } from "../components/SavedPopup";
import SharedLibrary from "../components/SharedLibrary";
import { IconAlert, IconArrowRight, IconUpload } from "../components/Icons";
import { termOfSave } from "../lib/courseCount";
import { normalizeCourse } from "../lib/courses";
import { saveDeadlines } from "../lib/deadlines";
import { linkLibraryDeadlines } from "../lib/dateChanges";
import { cachedLibrary, loadLibrary, markUsed, searchLibrary, shareDeadlines, whyNotInLibrary, type SharedSyllabus } from "../lib/library";
import { takeWantedCourse } from "../lib/courseLink";
import { useTour } from "../lib/tour";
import { supabaseConfigured } from "../lib/supabase";
import { logEvent, type EventCounts } from "../lib/metrics";
import { clearParseJob, startParse, takeParseResult, useParseJob } from "../lib/parseJob";
import { readSyllabusFile, type SyllabusFile } from "../lib/syllabusFile";
import type { Deadline, UndatedItem } from "../types";
import { useIsPhone } from "../lib/useIsPhone";

// Where the deadlines under review came from. It travels with them (in review, and in each unsaved batch for a retry)
// instead of sitting in its own state, so a second import finishing can't relabel a review that's already open.
// Only your own syllabus is shared to the library: a Canvas import only has upcoming items and no weights, so
// sharing it would replace a fuller syllabus (#62), and a library entry is already there.
type Source = { kind: "syllabus"; instructor: string | null } | { kind: "canvas" } | { kind: "library"; id: string };
// What the review popup shows. The syllabus text only comes from your own upload; undated items come from an
// upload or a library entry (bug 44), never Canvas.
type Review = { deadlines: Deadline[]; undated: UndatedItem[]; text: string | null; from: Source };
// What was confirmed in one review. share is the page's "Share with classmates" tick (#66) as it was when the review
// was confirmed, and only ever true for your own syllabus.
// undated is every item the syllabus gave no date for, kept so a retried save still shares them (bug 44).
type Batch = {
  parsed: Deadline[];
  added: Deadline[];
  undated: UndatedItem[];
  fixes: EventCounts;
  from: Source;
  share: boolean;
};

// The longest the page waits for the course library before showing without it
const LIBRARY_WAIT_MS = 3000;

function Upload() {
  const [text, setText] = useState("");
  // The chosen file: a PDF the backend reads, or another kind already turned into text (lib/syllabusFile.ts)
  const [file, setFile] = useState<Exclude<SyllabusFile, { kind: "calendar" }> | null>(null);
  // Counts files picked, so a slow Word document picked first can't replace one picked after it
  const picks = useRef(0);
  const calendar = useRef<CalendarFileImportHandle>(null);
  // A file is being dragged over the drop area (only changes how it looks)
  const [dragging, setDragging] = useState(false);
  // The syllabus being read lives in lib/parseJob.ts, not here, so it carries on if the student switches tabs
  const job = useParseJob();
  const loading = job.status === "reading";
  const [error, setError] = useState("");
  // The last review, kept after Cancel so "Back to review" can reopen it. Reading a syllabus again would cost
  // another parse from the day's limit (#46). It goes once it's saved or a newer review replaces it.
  const [review, setReview] = useState<Review | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  // A Canvas import is running (it lives in CanvasImport). Nothing else starts meanwhile, so two imports never race
  // for the review popup.
  const [canvasLoading, setCanvasLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  // Confirmed deadlines that failed to save. "Try saving again" retries them, and the next save takes them along,
  // so a later upload that saves can't drop them without a word (#46).
  const [unsaved, setUnsaved] = useState<Batch[]>([]);
  // Share your own uploads to the course library (#66). On by default; it sits at the bottom of the page, by choice.
  const [share, setShare] = useState(true);
  const navigate = useNavigate();
  // Phones: the paste box stays folded until asked for, and the main button is pinned above the tabs
  const isPhone = useIsPhone();
  const [pasteOpen, setPasteOpen] = useState(false);

  // Save what the user confirmed in the review popup, then show it on the calendar, where a popup says what was
  // added and offers to add the next course (components/SavedPopup.tsx).
  // added is undated items the user gave a date. Those dates are the user's guess, not the syllabus's,
  // so they're shared without it. undated is every item the syllabus gave no date for, the ones the user dated too:
  // that's what the course library keeps, so classmates who use it are asked about them as well (bug 44).
  // fixes is what the student changed in the review popup, counted once the save works (lib/metrics.ts)
  async function save(batches: Batch[]) {
    const all = batches.flatMap((b) => [...b.parsed, ...b.added]);
    if (all.length === 0) return;
    setSaving(true);
    setError("");
    try {
      const newIds = await saveDeadlines(all);
      setUnsaved([]);
      const notes = new Set<string>();
      // Courses the library has once this is saved (one used from it, or one just shared to it): the saved popup
      // offers their links to send to the class (lib/courseLink.ts)
      const inLibrary = new Set<string>();
      const coursesOf = (list: Deadline[]) => list.flatMap((d) => (d.course === null ? [] : [normalizeCourse(d.course)])).filter(Boolean);
      for (const { parsed, undated, fixes, from, share } of batches) {
        logEvent("review_saved", from.kind, fixes);
        // The review popup only offers sharing for your own syllabus, and only a syllabus source can reach
        // shareDeadlines. Said on the calendar when the student asked to share but classmates won't see it.
        const why = share && from.kind === "syllabus" ? whyNotInLibrary(parsed) : null;
        if (why) notes.add(why);
        // The library is a bonus: if it fails, the user's own deadlines are already saved, so carry on
        try {
          if (from.kind === "library") {
            await markUsed(from.id);
            // After markUsed: only people counted as using the entry are linked. This is what lets them hear
            // when classmates move one of these dates (lib/dateChanges.ts).
            await linkLibraryDeadlines(from.id);
            for (const course of coursesOf(parsed)) inLibrary.add(course);
          }
          // why is set when classmates wouldn't see it (its dates have all passed). Sharing it anyway made a
          // hidden entry that owned this course and prof, so nobody else's upload could be listed.
          else if (from.kind === "syllabus" && share && parsed.length > 0 && why === null) {
            await shareDeadlines(parsed, undated, from.instructor);
            for (const course of coursesOf(parsed)) inLibrary.add(course);
          }
        } catch (e) {
          console.error(e);
          if (from.kind !== "library") notes.add("Couldn't add it to the course library.");
        }
      }
      const courses = [...new Set(all.flatMap((d) => (d.course === null ? [] : [normalizeCourse(d.course)])))].filter(Boolean);
      // Which term it was for, so the calendar can ask how many courses they take then (lib/courseCount.ts)
      const term = termOfSave(all)?.key;
      const saved: SavedSummary = {
        courses,
        added: newIds.length,
        newIds,
        note: [...notes].join(" ") || null,
        inLibrary: courses.filter((c) => inLibrary.has(c)),
        term,
      };
      // saving stays on: this page is leaving, and turning it off first would hand a syllabus read that finished
      // meanwhile to this page instead of keeping it for the next visit
      navigate("/", { state: { saved } });
    } catch (e) {
      setUnsaved(batches);
      setError(e instanceof Error ? e.message : "Couldn't save deadlines.");
      setSaving(false);
    }
  }

  // Sent here by a course link's "Add to my calendar" (pages/Course.tsx): open that course's review, the same as
  // pressing "Use" on it in the library. Not while the guided tour is on this page: it opens when the tour ends.
  const touring = useTour() !== null;
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    if (touring || !supabaseConfigured) return;
    // Kept in the ref, so development's second run of this effect still has the course the first one took
    wanted.current ??= takeWantedCourse();
    const course = wanted.current;
    if (!course) return;
    let stale = false;
    searchLibrary(course)
      .then((found) => {
        if (stale) return;
        wanted.current = null;
        const entry = found.find((s) => s.course === course);
        if (!entry) {
          setError(`${course} isn't in the course library right now. Upload its syllabus below to add it.`);
          return;
        }
        setError("");
        setReview({ deadlines: entry.deadlines, undated: entry.undated, text: null, from: { kind: "library", id: entry.id } });
        setReviewOpen(true);
      })
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [touring]);

  function openReview(next: Review) {
    setError("");
    setReview(next);
    setReviewOpen(true);
  }

  // Any file is taken: a calendar export goes to the calendar import below, the rest is read as a syllabus
  async function pickFile(f: File | undefined) {
    if (!f) return;
    const mine = ++picks.current;
    setError("");
    try {
      const picked = await readSyllabusFile(f);
      if (mine !== picks.current) return;
      if (picked.kind === "calendar") {
        calendar.current?.pick(picked.file);
        return;
      }
      setFile(picked);
      // One or the other is sent, never a mix: the file wins while it's chosen, so the pasted text goes
      setText("");
    } catch (e) {
      if (mine === picks.current) setError(e instanceof Error ? e.message : "Couldn't read that file.");
    }
  }

  // Text in the box means the student has moved on from the file (see the textarea's onChange)
  function handleSubmit() {
    setError("");
    if (!file || text.trim()) startParse(null, text);
    else if (file.kind === "pdf") startParse(file.file, "");
    else startParse(null, file.text);
  }

  // When the syllabus has been read, here or while the student was on another tab, open the review popup.
  // Not while another review is open or saving: replacing it would save one import's items as the other's,
  // and a save moves to the calendar, which would drop it. The result waits in lib/parseJob.ts and opens once
  // the review is closed, or when the student comes back to Upload. A cancelled review that's only kept for
  // "Back to review" is replaced, like any newer review.
  const reviewing = reviewOpen || saving;
  useEffect(() => {
    if (reviewing) return;
    return takeParseResult((done) => {
      if (done.status === "failed") {
        setError(done.error);
        return;
      }
      openReview({
        deadlines: done.result.deadlines,
        undated: done.result.undated ?? [],
        text: done.text,
        from: { kind: "syllabus", instructor: done.result.instructor },
      });
    });
  }, [reviewing]);

  // Reading a syllabus, importing from Canvas and saving each block starting another import (or reopening a review,
  // which an import finishing would then replace)
  const busy = loading || canvasLoading || saving;

  // Saving status and the main button: in the paste box on desktop, pinned to the bottom on phones
  const actions = (
    <>
      {saving && (
        <span className="muted paste-status">
          <span className="spinner" /> Saving deadlines
        </span>
      )}
      {unsaved.length > 0 && !saving && (
        <button type="button" onClick={() => save(unsaved)} className="btn">
          Try saving again
        </button>
      )}
      {review && !reviewOpen && !saving && (
        <button type="button" onClick={() => setReviewOpen(true)} disabled={busy} className="btn">
          Back to review
        </button>
      )}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={busy || (!text.trim() && !file)}
        className="btn btn-primary"
      >
        {loading ? (
          <>
            <span className="spinner" /> Finding deadlines
          </>
        ) : (
          <>
            Find deadlines <IconArrowRight />
          </>
        )}
      </button>
    </>
  );

  // The course library sits above the upload box, so the page waits for it (lib/library.ts usually has it already)
  // and draws everything at once. Before, the upload box showed first and got pushed down when the library came in
  // a few seconds later. Not forever: after a few seconds the page shows without it.
  const [libraryReady, setLibraryReady] = useState(() => !supabaseConfigured || cachedLibrary() !== null);
  useEffect(() => {
    if (libraryReady) return;
    let stale = false;
    const ready = () => {
      if (!stale) setLibraryReady(true);
    };
    const giveUp = setTimeout(ready, LIBRARY_WAIT_MS);
    loadLibrary().then(ready, ready);
    return () => {
      stale = true;
      clearTimeout(giveUp);
    };
  }, [libraryReady]);

  const pageHead = (
    <div className="page-head">
      <div>
        <h1 className="page-title">Upload</h1>
        <p className="page-sub">
          Upload your syllabus or paste the text. Assignments, labs, quizzes and exams are pulled out, and you check them
          before they're saved to your calendar.
        </p>
      </div>
    </div>
  );

  // Shown where the student is looking when it happens: under the upload boxes, next to the button, on desktop,
  // and in the pinned bar above the button on phones. It used to sit under Canvas and calendar import, off screen,
  // so tapping the button seemed to do nothing. role="alert" reads it out to screen readers.
  const errorNotice = error && (
    <div className="notice notice-error" role="alert">
      <IconAlert />
      <span>{error}</span>
    </div>
  );

  if (!libraryReady) {
    return (
      <main className="page add-page">
        {pageHead}
        <div role="status">
          <span className="sr-only">Loading the course library</span>
          <span className="skel upload-wait" aria-hidden="true" />
        </div>
      </main>
    );
  }

  return (
    <main className="page add-page">
      {pageHead}

      <SharedLibrary
        disabled={busy}
        onUse={(s: SharedSyllabus) =>
          openReview({
            deadlines: s.deadlines,
            undated: s.undated,
            text: null,
            from: { kind: "library", id: s.id },
          })
        }
      />

      <div className="add-grid">
        <label
          onDragEnter={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            pickFile(e.dataTransfer.files[0]);
          }}
          className={`panel dropzone${dragging ? " is-drag" : ""}`}
          data-tour="upload-file"
        >
          <input
            type="file"
            className="sr-only"
            onChange={(e) => {
              pickFile(e.target.files?.[0]);
              // So choosing the same file again, after fixing it, still counts as a change
              e.target.value = "";
            }}
          />
          <span className="icon-tile">
            <IconUpload />
          </span>
          <span className="dz-title">{dragging ? "Drop to upload" : file ? file.file.name : "Upload your syllabus"}</span>
          {/* Phones and tablets can't drag files in, so they get "Tap to..." instead (see .dz-touch in index.css) */}
          <span className="muted dz-pointer">
            {file ? "Drag another here or " : "Drag it here or "}
            <span className="dz-link">{file ? "choose a different file" : "choose a file"}</span>
          </span>
          <span className="muted dz-touch">
            Tap to <span className="dz-link">{file ? "choose a different file" : "choose a file"}</span>
          </span>
          <span className="dz-hint muted">
            PDF, Word, slides or text. A calendar file (.ics) goes to your calendar. Scanned pages won't work.
          </span>
        </label>

        {!isPhone || pasteOpen || text ? (
          <div className="panel paste">
            <div className="section-head">
              <label className="section-title" htmlFor="syllabus-text">
                Paste text
              </label>
              <span className="muted tabular">{text.length.toLocaleString()} characters</span>
            </div>
            <textarea
              id="syllabus-text"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                // "Couldn't read this PDF, try pasting the text": pasting has to actually switch to the text.
                // Before, the file stayed chosen and was sent again, with the same error, until a reload.
                if (e.target.value.trim()) setFile(null);
              }}
              placeholder="Paste the schedule or assignment list from your syllabus"
              rows={9}
              className="input paste-area"
              // Phones: it was just unfolded on purpose, so bring up the keyboard
              autoFocus={isPhone && pasteOpen}
            />
            {!isPhone && <div className="paste-foot">{actions}</div>}
          </div>
        ) : (
          <button type="button" className="paste-open" onClick={() => setPasteOpen(true)}>
            Or paste the text instead
          </button>
        )}

        {loading && (
          <div className="busy-overlay" role="status" aria-live="polite">
            <span className="spinner" />
            <div>
              <p className="section-title">Reading your syllabus</p>
              <p className="muted">Finding assignments, labs, quizzes and exams. Long syllabi take longer.</p>
              {/* A read that hangs used to leave no way out but a reload; this stops it so another can start */}
              <button type="button" className="btn busy-cancel" onClick={clearParseJob}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {!isPhone && errorNotice}

      {/* Side by side on a computer, one under the other on a phone (.import-pair in index.css) */}
      <div className="import-pair">
        <CanvasImport
          disabled={loading || saving}
          onLoadingChange={setCanvasLoading}
          onImported={(deadlines) => openReview({ deadlines, undated: [], text: null, from: { kind: "canvas" } })}
        />

        <CalendarFileImport ref={calendar} disabled={loading || saving} />
      </div>

      <fieldset className="options">
        <legend className="section-title">Options</legend>
        <label className="option">
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
          <span>
            <span className="option-label">Share with classmates</span>
            <span className="muted">
              Add the deadlines you confirm to the course library. Your name and email are never shown.
            </span>
          </span>
        </label>
      </fieldset>

      {isPhone && (
        <div className="phone-bar">
          {errorNotice}
          {actions}
        </div>
      )}

      {review && reviewOpen && (
        <ReviewPopup
          deadlines={review.deadlines}
          undated={review.undated}
          source={review.from.kind}
          syllabusText={review.text}
          onDone={(parsed, added, undated, fixes) => {
            setReview(null);
            setReviewOpen(false);
            // Canvas imports aren't shared (#62) and a library entry is already there
            const shared = share && review.from.kind === "syllabus";
            save([...unsaved, { parsed, added, undated, fixes, from: review.from, share: shared }]);
          }}
          onCancel={() => {
            setReviewOpen(false);
            // Nothing was found, so there's nothing to go back to
            if (review.deadlines.length + review.undated.length === 0) setReview(null);
          }}
        />
      )}
    </main>
  );
}

export default Upload;
