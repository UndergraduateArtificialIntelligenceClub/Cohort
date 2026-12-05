// Upload page UI: issue #28
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import CalendarFileImport from "../components/CalendarFileImport";
import CanvasImport from "../components/CanvasImport";
import ReviewPopup from "../components/ReviewPopup";
import type { SavedSummary } from "../components/SavedPopup";
import SharedLibrary from "../components/SharedLibrary";
import { IconAlert, IconArrowRight, IconUpload } from "../components/Icons";
import { normalizeCourse } from "../lib/courses";
import { saveDeadlines } from "../lib/deadlines";
import { linkLibraryDeadlines } from "../lib/dateChanges";
import { markUsed, shareDeadlines, whyNotInLibrary, type SharedSyllabus } from "../lib/library";
import { logEvent, type EventCounts } from "../lib/metrics";
import { startParse, takeParseResult, useParseJob } from "../lib/parseJob";
import type { Deadline, UndatedItem } from "../types";
import { useIsPhone } from "../lib/useIsPhone";

// The backend's MAX_PDF_SIZE (backend/main.py). Checked here too so a 30 MB PDF is refused before it's uploaded (#46)
const MAX_PDF_BYTES = 10_000_000;

// Where a review's deadlines came from. It's kept with the review and with a failed save, so retrying uses that
// review's own source instead of whatever was opened since. sharedId is the classmate's shared syllabus for "library".
type Origin = { kind: "syllabus" | "canvas" | "library"; sharedId: string | null; instructor: string | null };
// What the review popup shows: undated items and the syllabus text only come from your own upload
type Review = { deadlines: Deadline[]; undated: UndatedItem[]; text: string | null; origin: Origin };
// What was confirmed in one review. share is the popup's "Share with classmates" tick (#66).
type Batch = { parsed: Deadline[]; added: Deadline[]; fixes: EventCounts; origin: Origin; share: boolean };

function Upload() {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File|null>(null);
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
  const [saving, setSaving] = useState(false);
  // Confirmed deadlines that failed to save. "Try saving again" retries them, and the next save takes them along,
  // so a later upload that saves can't drop them without a word (#46).
  const [unsaved, setUnsaved] = useState<Batch[]>([]);
  const navigate = useNavigate();
  // Phones: the paste box stays folded until asked for, and the main button is pinned above the tabs
  const isPhone = useIsPhone();
  const [pasteOpen, setPasteOpen] = useState(false);

  // Save what the user confirmed in the review popup, then show it on the calendar, where a popup says what was
  // added and offers to add the next course (components/SavedPopup.tsx).
  // added is undated items the user gave a date. Those dates are the user's guess, not the syllabus's,
  // so they stay out of the course library for now.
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
      for (const { parsed, fixes, origin, share } of batches) {
        logEvent("review_saved", origin.kind, fixes);
        // share is only ever true for your own syllabus: the review popup doesn't offer it for Canvas (#62) or the
        // library. Said on the calendar when the student asked to share but classmates won't see it.
        const why = share ? whyNotInLibrary(parsed) : null;
        if (why) notes.add(why);
        // The library is a bonus: if it fails, the user's own deadlines are already saved, so carry on
        try {
          if (origin.sharedId) {
            await markUsed(origin.sharedId);
            // After markUsed: only people counted as using the entry are linked. This is what lets them hear
            // when classmates move one of these dates (lib/dateChanges.ts).
            await linkLibraryDeadlines(origin.sharedId);
          }
          // why is set when classmates wouldn't see it (its dates have all passed). Sharing it anyway made a
          // hidden entry that owned this course and prof, so nobody else's upload could be listed.
          else if (share && parsed.length > 0 && why === null) await shareDeadlines(parsed, origin.instructor);
        } catch (e) {
          console.error(e);
          if (!origin.sharedId) notes.add("Couldn't add it to the course library.");
        }
      }
      const courses = [...new Set(all.flatMap((d) => (d.course === null ? [] : [normalizeCourse(d.course)])))].filter(Boolean);
      const saved: SavedSummary = { courses, added: newIds.length, newIds, note: [...notes].join(" ") || null };
      navigate("/", { state: { saved } });
    } catch (e) {
      setUnsaved(batches);
      setError(e instanceof Error ? e.message : "Couldn't save deadlines.");
    } finally {
      setSaving(false);
    }
  }

  function openReview(next: Review) {
    setError("");
    setReview(next);
    setReviewOpen(true);
  }

  function pickFile(f: File | undefined){
    if (!f) return;
    if (f.type !== "application/pdf"){
      setError("That file isn't a PDF.");
      return;
    }
    if (f.size > MAX_PDF_BYTES) {
      setError("That PDF is over 10 MB. Try pasting the text instead.");
      return;
    }
    setError("");
    setFile(f);
    // One or the other is sent, never a mix: the PDF wins while it's chosen, so the pasted text goes
    setText("");
  }

  // Text in the box means the student has moved on from the PDF (see the textarea's onChange)
  function handleSubmit() {
    setError("");
    startParse(file && !text.trim() ? file : null, text);
  }

  // When the syllabus has been read, here or while the student was on another tab, open the review popup
  useEffect(
    () =>
      takeParseResult((done) => {
        if (done.status === "failed") {
          setError(done.error);
          return;
        }
        openReview({
          deadlines: done.result.deadlines,
          undated: done.result.undated ?? [],
          text: done.text,
          origin: { kind: "syllabus", sharedId: null, instructor: done.result.instructor },
        });
      }),
    [],
  );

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
        <button type="button" onClick={() => setReviewOpen(true)} disabled={loading} className="btn">
          Back to review
        </button>
      )}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={loading || saving || (!text.trim() && !file)}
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

  // Shown where the student is looking when it happens: under the upload boxes, next to the button, on desktop,
  // and in the pinned bar above the button on phones. It used to sit under Canvas and calendar import, off screen,
  // so tapping the button seemed to do nothing. role="alert" reads it out to screen readers.
  const errorNotice = error && (
    <div className="notice notice-error" role="alert">
      <IconAlert />
      <span>{error}</span>
    </div>
  );

  return (
    <main className="page add-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Upload</h1>
          <p className="page-sub">
            Upload a PDF or paste the text. Assignments, labs, quizzes and exams are pulled out, and you check them
            before they're saved to your calendar.
          </p>
        </div>
      </div>

      <SharedLibrary
        disabled={loading || saving}
        onUse={(s: SharedSyllabus) =>
          openReview({
            deadlines: s.deadlines,
            undated: [],
            text: null,
            origin: { kind: "library", sharedId: s.id, instructor: s.instructor },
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
        >
          <input
            type="file"
            accept="application/pdf"
            className="sr-only"
            onChange={(e) => pickFile(e.target.files?.[0])}
          />
          <span className="icon-tile">
            <IconUpload />
          </span>
          <span className="dz-title">{dragging ? "Drop to upload" : file ? file.name : "Upload a PDF"}</span>
          {/* Phones and tablets can't drag files in, so they get "Tap to..." instead (see .dz-touch in index.css) */}
          <span className="muted dz-pointer">
            {file ? "Drag another here or " : "Drag it here or "}
            <span className="dz-link">{file ? "choose a different file" : "choose a file"}</span>
          </span>
          <span className="muted dz-touch">
            Tap to <span className="dz-link">{file ? "choose a different PDF" : "choose a PDF"}</span>
          </span>
          <span className="dz-hint muted">The PDF needs selectable text. Scanned pages won't work.</span>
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
                // Before, the PDF stayed chosen and was sent again, with the same error, until a reload.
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
            </div>
          </div>
        )}
      </div>

      {!isPhone && errorNotice}

      <CanvasImport
        disabled={loading || saving}
        onImported={(deadlines) =>
          openReview({ deadlines, undated: [], text: null, origin: { kind: "canvas", sharedId: null, instructor: null } })
        }
      />

      <CalendarFileImport disabled={loading || saving} />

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
          source={review.origin.kind}
          syllabusText={review.text}
          onDone={(parsed, added, fixes, share) => {
            setReview(null);
            setReviewOpen(false);
            save([...unsaved, { parsed, added, fixes, origin: review.origin, share }]);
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
