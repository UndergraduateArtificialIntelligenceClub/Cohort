// Upload page UI: issue #28
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import CalendarFileImport, { type CalendarFileImportHandle } from "../components/CalendarFileImport";
import CanvasImport from "../components/CanvasImport";
import ReviewList from "../components/ReviewList";
import type { SavedSummary } from "../components/SavedPopup";
import SharedLibrary from "../components/SharedLibrary";
import { IconAlert, IconArrowRight, IconUpload } from "../components/Icons";
import { Button, Notice, PageHeader, Spinner, Textarea } from "../components/ui";
import { normalizeCourse } from "../lib/courses";
import { saveDeadlines } from "../lib/deadlines";
import { linkLibraryDeadlines } from "../lib/dateChanges";
import { markUsed, shareDeadlines, whyNotInLibrary, type SharedSyllabus } from "../lib/library";
import { logEvent, type EventCounts } from "../lib/metrics";
import { clearParseJob, startParse, takeParseResult, useParseJob } from "../lib/parseJob";
import { readSyllabusFile, type SyllabusFile } from "../lib/syllabusFile";
import type { Deadline, UndatedItem } from "../types";
import { useIsPhone } from "../lib/useIsPhone";

// Where the deadlines under review came from. It travels with them (in review, and in each unsaved batch) instead of
// sitting in its own state, so a second import finishing can't relabel a review that's already open (#205). Only your
// own syllabus is shared to the library: a Canvas import only has upcoming items and no weights, so sharing it would
// replace a fuller syllabus (#62), and a library entry is already there.
type Source = { kind: "syllabus"; instructor: string | null } | { kind: "canvas" } | { kind: "library"; id: string };
// What the review shows. The syllabus text only comes from your own upload; undated items come from an upload or a
// library entry (bug 44, #221), never Canvas.
type Review = { deadlines: Deadline[]; undated: UndatedItem[]; text: string | null; from: Source };
// What was confirmed in one review. share is the review's "Share with classmates" tick (#66), only offered for a
// syllabus. undated is every item the syllabus gave no date for, kept so a retried save still shares them (bug 44).
type Batch = {
  parsed: Deadline[];
  added: Deadline[];
  undated: UndatedItem[];
  fixes: EventCounts;
  from: Source;
  share: boolean;
};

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
  // The last review. The page turns into it while reviewOpen is on. It's kept after Cancel so "Back to review" can
  // reopen it, since reading a syllabus again would cost another parse from the day's limit (#217). It goes once
  // it's saved or a newer review replaces it.
  const [review, setReview] = useState<Review | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  // A Canvas import is running (it lives in CanvasImport). Nothing else starts meanwhile, so two imports never race
  // for the review.
  const [canvasLoading, setCanvasLoading] = useState(false);
  // A failed save keeps the review on screen with the error, so pressing Add again retries and nothing is lost
  const [saving, setSaving] = useState(false);
  // Confirmed deadlines from earlier reviews that failed to save. "Try saving again" retries them, and the next save
  // takes them along, so a later upload that saves can't drop them without a word (#217). failed is the kept
  // review's own last try, which joins them if a newer review replaces it.
  const [unsaved, setUnsaved] = useState<Batch[]>([]);
  const [failed, setFailed] = useState<Batch | null>(null);
  // Share your own uploads to the course library (#66). Asked in the review, since it's about what gets saved.
  const [share, setShare] = useState(true);
  const navigate = useNavigate();
  // The paste box stays folded until asked for (or until text is pasted onto the page, below), so the drop area is
  // the one thing to look at. Phones pin the main button above the tabs.
  const isPhone = useIsPhone();
  const [pasteOpen, setPasteOpen] = useState(false);
  const showPaste = pasteOpen || text !== "";
  // The main button only shows once there's something to read
  const ready = file !== null || text.trim() !== "";

  // The review replaces the whole page, so it starts at the top. Saving counts too: a save moves to the calendar.
  // A cancelled review that's only kept for "Back to review" is replaced by a newer one, like any review.
  const reviewing = reviewOpen || saving;
  useLayoutEffect(() => {
    window.scrollTo({ top: 0 });
  }, [reviewing]);

  // Reading a syllabus, importing from Canvas and saving each block starting another import
  const busy = loading || canvasLoading || saving;

  // Pasting anywhere on the page (not into a field) is a clear "here's my syllabus": a copied file is picked like
  // a dropped one, and copied text opens the paste box with it already in.
  // Not while a syllabus is being read or reviewed, and never over text that's already in the box.
  const pasteOff = busy || reviewing;
  const hasText = text !== "";
  useEffect(() => {
    if (pasteOff) return;
    function onPaste(e: ClipboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']") || !e.clipboardData) return;
      const copied = e.clipboardData.files[0];
      const pasted = e.clipboardData.getData("text");
      if (copied) {
        e.preventDefault();
        pickFile(copied);
      } else if (pasted.trim() && !hasText) {
        e.preventDefault();
        setText(pasted);
        setPasteOpen(true);
      }
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [pasteOff, hasText]);

  // Save what the user confirmed in the review, then show it on the calendar, where a popup says what was
  // added and offers to add the next course (components/SavedPopup.tsx).
  // added is undated items the user gave a date. Those dates are the user's guess, not the syllabus's,
  // so they're shared without it. undated is every item the syllabus gave no date for, the ones the user dated too:
  // that's what the course library keeps, so classmates who use it are asked about them as well (bug 44).
  // fixes is what the student changed in the review, counted once the save works (lib/metrics.ts)
  // batches: what to save, the earlier failed ones first. fromReview: the last one is the open review's, which stays
  // on screen if this fails (the others wait in unsaved).
  async function save(batches: Batch[], fromReview: boolean) {
    const all = batches.flatMap((b) => [...b.parsed, ...b.added]);
    if (all.length === 0) return;
    setSaving(true);
    setError("");
    try {
      const newIds = await saveDeadlines(all);
      setUnsaved([]);
      setFailed(null);
      const notes = new Set<string>();
      for (const { parsed, undated, fixes, from, share } of batches) {
        logEvent("review_saved", from.kind, fixes);
        // Only a syllabus can be shared. Said on the calendar when the student asked to share but classmates
        // won't see it.
        const why = share && from.kind === "syllabus" ? whyNotInLibrary(parsed) : null;
        if (why) notes.add(why);
        // The library is a bonus: if it fails, the user's own deadlines are already saved, so carry on
        try {
          if (from.kind === "library") {
            await markUsed(from.id);
            // After markUsed: only people counted as using the entry are linked. This is what lets them hear
            // when classmates move one of these dates (lib/dateChanges.ts).
            await linkLibraryDeadlines(from.id);
          }
          // why is set when classmates wouldn't see it (its dates have all passed). Sharing it anyway made a
          // hidden entry that owned this course and prof, so nobody else's upload could be listed.
          else if (from.kind === "syllabus" && share && parsed.length > 0 && why === null)
            await shareDeadlines(parsed, undated, from.instructor);
        } catch (e) {
          console.error(e);
          if (from.kind !== "library") notes.add("Couldn't add it to the course library.");
        }
      }
      const courses = [...new Set(all.flatMap((d) => (d.course === null ? [] : [normalizeCourse(d.course)])))].filter(Boolean);
      const saved: SavedSummary = { courses, added: newIds.length, newIds, note: [...notes].join(" ") || null };
      // saving stays on: this page is leaving, and turning it off first would hand a syllabus read that finished
      // meanwhile to this page instead of keeping it for the next visit
      navigate("/", { state: { saved } });
    } catch (e) {
      if (fromReview) {
        setUnsaved(batches.slice(0, -1));
        setFailed(batches[batches.length - 1]);
      } else setUnsaved(batches);
      setError(e instanceof Error ? e.message : "Couldn't save deadlines.");
      setSaving(false);
    }
  }

  // Opens a new review in place of the last one. That one's failed save, if any, waits to go in with the next.
  function openReview(next: Review) {
    setError("");
    if (failed) setUnsaved((current) => [...current, failed]);
    setFailed(null);
    setReview(next);
    setReviewOpen(true);
  }

  // Any file is taken (#166): a calendar export goes to the calendar import below, the rest is read as a syllabus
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

  // When the syllabus has been read, here or while the student was on another tab, open the review.
  // Not while another review is open or saving (#205): replacing it would save one import's items as the other's,
  // and a save moves to the calendar, which would drop it. The result waits in lib/parseJob.ts and opens once
  // the review is closed, or when the student comes back to Upload.
  // An effect event, so it sees the latest failed save (openReview) without subscribing again
  const onParsed = useEffectEvent((done: Parameters<Parameters<typeof takeParseResult>[0]>[0]) => {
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
  useEffect(() => {
    if (reviewing) return;
    return takeParseResult(onParsed);
  }, [reviewing]);

  // The main button: in the paste box on desktop, pinned to the bottom on phones. Before it, a way back to a
  // cancelled review and a retry for a save that failed.
  const actions = (
    <>
      {unsaved.length > 0 && !saving && (
        <Button onClick={() => save(unsaved, false)} disabled={busy}>
          Try saving again
        </Button>
      )}
      {review && !reviewOpen && !saving && (
        <Button onClick={() => setReviewOpen(true)} disabled={busy}>
          Back to review
        </Button>
      )}
      {ready && (
        <Button variant="primary" onClick={handleSubmit} disabled={canvasLoading || saving} loading={loading}>
          {loading ? (
            "Finding deadlines"
          ) : (
            <>
              Find deadlines <IconArrowRight />
            </>
          )}
        </Button>
      )}
    </>
  );
  const showActions = ready || (unsaved.length > 0 && !saving) || (review !== null && !reviewOpen && !saving);

  // Inside the drop area, which is one big file picker: this opens the paste box instead (and stops the click from
  // reaching the file picker too)
  const pasteLink = (
    <button
      type="button"
      className="dz-link dz-paste"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setPasteOpen(true);
      }}
    >
      paste text
    </button>
  );

  if (review && reviewOpen) {
    return (
      <main className="page add-page home-narrow">
        <ReviewList
          deadlines={review.deadlines}
          undated={review.undated}
          source={review.from.kind}
          syllabusText={review.text}
          share={share}
          onShare={setShare}
          saving={saving}
          error={error}
          onDone={(parsed, added, undated, fixes) =>
            save(
              [...unsaved, { parsed, added, undated, fixes, from: review.from, share: review.from.kind === "syllabus" && share }],
              true
            )
          }
          // Back to what was uploaded or pasted, still there, to try again or pick another. The review is kept for
          // "Back to review" (#217), unless nothing was found.
          onCancel={() => {
            setError("");
            setReviewOpen(false);
            if (review.deadlines.length + review.undated.length === 0) setReview(null);
          }}
        />
      </main>
    );
  }

  // Shown where the student is looking when it happens (#202): under the upload box on desktop, and in the pinned
  // bar above the button on phones. It used to sit under the library, Canvas and calendar import, off screen, so
  // pressing the button seemed to do nothing. role="alert" reads it out to screen readers.
  const errorNotice = error && (
    <Notice tone="error" role="alert">
      <IconAlert />
      <span>{error}</span>
    </Notice>
  );

  return (
    <main className="page add-page home-narrow">
      <PageHeader title="Upload" />

      <div className={`add-grid${showPaste ? "" : " is-single"}`}>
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
          {/* One line for both ways in (the whole area is clickable, and takes a dropped file), then the other way to
              add a syllabus. Phones and tablets can't drag files in, so they get "Tap here" instead (.dz-touch). */}
          <span className="muted dz-pointer">
            {file ? "Click or drop another here, or " : "Click or drop it here, or "}
            {pasteLink}
          </span>
          <span className="muted dz-touch">
            {file ? "Tap here for another, or " : "Tap here, or "}
            {pasteLink}
          </span>
          <span className="dz-hint muted">
            PDF, Word, slides or text. A calendar file (.ics) goes to your calendar. Scanned pages won't work.
          </span>
        </label>

        {showPaste ? (
          <div className="panel paste">
            <div className="section-head">
              <label className="section-title" htmlFor="syllabus-text">
                Paste text
              </label>
              <span className="muted tabular">{text.length.toLocaleString()} characters</span>
            </div>
            <Textarea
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
              className="paste-area"
              // It was just unfolded on purpose, so put the cursor in it
              autoFocus={pasteOpen && !text}
            />
            {!isPhone && <div className="paste-foot">{actions}</div>}
          </div>
        ) : (
          !isPhone &&
          showActions && (
            <div className="add-more">
              <div className="paste-foot">{actions}</div>
            </div>
          )
        )}

        {loading && (
          <div className="busy-overlay" role="status" aria-live="polite">
            <Spinner />
            <div>
              <p className="section-title">Reading your syllabus</p>
              <p className="muted">Finding assignments, labs, quizzes and exams. Long syllabi take longer.</p>
              {/* A read that hangs used to leave no way out but a reload; this stops it so another can start (#219) */}
              <Button className="busy-cancel" onClick={clearParseJob}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Phones without the pinned bar (nothing chosen yet) show it here instead */}
      {(!isPhone || !showActions) && errorNotice}

      <SharedLibrary
        disabled={busy}
        onUse={(s: SharedSyllabus) => {
          openReview({ deadlines: s.deadlines, undated: s.undated, text: null, from: { kind: "library", id: s.id } });
        }}
      />

      <CanvasImport
        disabled={loading || saving}
        onLoadingChange={setCanvasLoading}
        onImported={(deadlines) => {
          openReview({ deadlines, undated: [], text: null, from: { kind: "canvas" } });
        }}
      />

      <CalendarFileImport ref={calendar} disabled={loading || saving} />

      {isPhone && showActions && (
        <div className="phone-bar">
          {errorNotice}
          {actions}
        </div>
      )}
    </main>
  );
}

export default Upload;
