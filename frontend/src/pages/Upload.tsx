// Upload page UI: issue #28
import { useEffect, useLayoutEffect, useState } from "react";
import { useNavigate } from "react-router";
import CanvasImport from "../components/CanvasImport";
import ReviewList from "../components/ReviewList";
import type { SavedSummary } from "../components/SavedPopup";
import SharedLibrary from "../components/SharedLibrary";
import { IconAlert, IconArrowRight, IconUpload } from "../components/Icons";
import { Button, Notice, PageHeader, Spinner, Textarea } from "../components/ui";
import { API } from "../lib/config";
import { normalizeCourse } from "../lib/courses";
import { saveDeadlines } from "../lib/deadlines";
import { linkLibraryDeadlines } from "../lib/dateChanges";
import { markUsed, shareDeadlines, whyNotInLibrary, type SharedSyllabus } from "../lib/library";
import { logEvent, type EventCounts } from "../lib/metrics";
import type { Deadline, ParseResponse, UndatedItem } from "../types";
import { authHeaders } from "../lib/supabase";
import { useIsPhone } from "../lib/useIsPhone";

function Upload() {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File|null>(null);
  // A file is being dragged over the drop area (only changes how it looks)
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // What's being reviewed (the page turns into the review while this is set). Undated items and the syllabus text
  // only come from your own upload.
  const [pending, setPending] = useState<{ deadlines: Deadline[]; undated: UndatedItem[]; text: string | null } | null>(null);
  // A failed save keeps the review on screen with the error, so pressing Add again retries and nothing is lost
  const [saving, setSaving] = useState(false);
  // Where the deadlines under review came from: a classmate's shared syllabus (its id), or null for your own upload
  const [fromShared, setFromShared] = useState<string | null>(null);
  // A Canvas import only has upcoming items and no weights, so sharing it would replace a fuller syllabus in the library (#62)
  const [fromCanvas, setFromCanvas] = useState(false);
  const [instructor, setInstructor] = useState<string | null>(null);
  // Share your own uploads to the course library (#66). Asked in the review, since it's about what gets saved.
  const [share, setShare] = useState(true);
  const navigate = useNavigate();
  // The paste box stays folded until asked for (or until text is pasted onto the page, below), so the PDF drop
  // area is the one thing to look at. Phones pin the main button above the tabs.
  const isPhone = useIsPhone();
  const [pasteOpen, setPasteOpen] = useState(false);
  const showPaste = pasteOpen || text !== "";
  // The main button only shows once there's something to read
  const ready = file !== null || text.trim() !== "";

  // The review replaces the whole page, so it starts at the top
  const reviewing = pending !== null;
  useLayoutEffect(() => {
    window.scrollTo({ top: 0 });
  }, [reviewing]);

  // Pasting anywhere on the page (not into a field) is a clear "here's my syllabus": a copied PDF is picked like
  // a dropped one, and copied text opens the paste box with it already in.
  // Not while a syllabus is being read or reviewed, and never over text that's already in the box.
  const busy = loading || reviewing;
  const hasText = text !== "";
  useEffect(() => {
    if (busy) return;
    function onPaste(e: ClipboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']") || !e.clipboardData) return;
      const pdf = [...e.clipboardData.files].find((f) => f.type === "application/pdf");
      const pasted = e.clipboardData.getData("text");
      if (pdf) {
        e.preventDefault();
        setError("");
        setFile(pdf);
      } else if (pasted.trim() && !hasText) {
        e.preventDefault();
        setText(pasted);
        setPasteOpen(true);
      }
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [busy, hasText]);

  // Save what the user confirmed in the review, then show it on the calendar, where a popup says what was
  // added and offers to add the next course (components/SavedPopup.tsx).
  // added is undated items the user gave a date. Those dates are the user's guess, not the syllabus's,
  // so they stay out of the course library for now.
  // fixes is what the student changed in the review, counted once the save works (lib/metrics.ts)
  async function save(parsed: Deadline[], added: Deadline[], fixes: EventCounts) {
    if (parsed.length + added.length === 0) return;
    setSaving(true);
    setError("");
    try {
      const all = [...parsed, ...added];
      const newCount = await saveDeadlines(all);
      logEvent("review_saved", fromShared ? "library" : fromCanvas ? "canvas" : "syllabus", fixes);
      // Said on the calendar when the student asked to share but classmates won't see it
      let note = share && !fromShared ? whyNotInLibrary(parsed, fromCanvas) : null;
      // The library is a bonus: if it fails, the user's own deadlines are already saved, so carry on
      try {
        if (fromShared) {
          await markUsed(fromShared);
          // After markUsed: only people counted as using the entry are linked. This is what lets them hear
          // when classmates move one of these dates (lib/dateChanges.ts).
          await linkLibraryDeadlines(fromShared);
        }
        // note is set when classmates wouldn't see it (its dates have all passed). Sharing it anyway made a
        // hidden entry that owned this course and prof, so nobody else's upload could be listed.
        else if (share && !fromCanvas && parsed.length > 0 && note === null) await shareDeadlines(parsed, instructor);
      } catch (e) {
        console.error(e);
        if (!fromShared) note = "Couldn't add it to the course library.";
      }
      const courses = [...new Set(all.flatMap((d) => (d.course === null ? [] : [normalizeCourse(d.course)])))].filter(Boolean);
      const saved: SavedSummary = { courses, added: newCount, note };
      navigate("/", { state: { saved } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save deadlines.");
    } finally {
      setSaving(false);
    }
  }

  function pickFile(f: File | undefined){
    if (!f) return;
    if (f.type !== "application/pdf"){
      setError("That file isn't a PDF.");
      return;
    }
    setError("");
    setFile(f);
    // One or the other is sent, never a mix: the PDF wins while it's chosen, so the pasted text goes
    setText("");
  }

  // Turns a failed backend response into a readable message.
  // FastAPI sends errors as { "detail": "..." }
  async function readError(res: Response) {
    try {
      const body = await res.json();
      if (typeof body.detail === "string") return body.detail;
    } catch {
      // the body wasn't JSON, so fall through to the generic message
    }
    return `Server error (${res.status})`;
  }

  // Reads what's on the page, or what the quick add bar sent (before the page's own state has caught up)
  async function handleSubmit() {
    setLoading(true);
    setError("");
    try {
      let data: ParseResponse;
      const auth = await authHeaders(); // the backend only parses for logged in users

      // Text in the box means the student has moved on from the PDF (see the textarea's onChange)
      if (file && !text.trim()) {
        const form = new FormData();
        form.append("file", file);    // matches the /parse-pdf endpoint (#25)
        const res = await fetch(`${API}/parse-pdf`, { method: "POST", headers: auth, body: form });
        if (!res.ok) throw new Error(await readError(res));
        data = await res.json();
      } else {
        const res = await fetch(`${API}/parse`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...auth },
          body: JSON.stringify({ text: text }),
        });
        if (!res.ok) throw new Error(await readError(res));
        data = await res.json();
      }
      logEvent("parsed", "syllabus", { found: data.deadlines.length, undated: data.undated?.length ?? 0 });

      setFromShared(null);
      setFromCanvas(false);
      setInstructor(data.instructor);
      // An older backend sends neither; fall back to what was pasted for the course name check
      setPending({ deadlines: data.deadlines, undated: data.undated ?? [], text: data.text ?? (file ? null : text) });
    } catch (e) {
      logEvent("parse_failed", "syllabus");
      if (e instanceof TypeError) {
        setError("Couldn't reach the server. Is the backend running?");
      } else if (e instanceof Error) {
        setError(e.message);
      } else {
        setError("Something went wrong.");
      }
    } finally {
      setLoading(false);
    }
  }

  // The main button: in the paste box on desktop, pinned to the bottom on phones
  const actions = (
    <>
      <Button variant="primary" onClick={handleSubmit} disabled={!text.trim() && !file} loading={loading}>
        {loading ? (
          "Finding deadlines"
        ) : (
          <>
            Find deadlines <IconArrowRight />
          </>
        )}
      </Button>
    </>
  );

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

  if (pending) {
    return (
      <main className="page add-page home-narrow">
        <ReviewList
          deadlines={pending.deadlines}
          undated={pending.undated}
          source={fromShared ? "library" : fromCanvas ? "canvas" : "syllabus"}
          syllabusText={pending.text}
          share={share}
          onShare={setShare}
          saving={saving}
          error={error}
          onDone={save}
          // Back to what was uploaded or pasted, still there, to try again or pick another
          onCancel={() => {
            setError("");
            setPending(null);
          }}
        />
      </main>
    );
  }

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
            accept="application/pdf"
            className="sr-only"
            onChange={(e) => pickFile(e.target.files?.[0])}
          />
          <span className="icon-tile">
            <IconUpload />
          </span>
          <span className="dz-title">{dragging ? "Drop to upload" : file ? file.name : "Upload a PDF"}</span>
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
          <span className="dz-hint muted">The PDF needs selectable text. Scanned pages won't work.</span>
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
                // Before, the PDF stayed chosen and was sent again, with the same error, until a reload.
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
          ready && (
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
            </div>
          </div>
        )}
      </div>

      <SharedLibrary
        disabled={loading}
        onUse={(s: SharedSyllabus) => {
          setError("");
          setFromShared(s.id);
          setFromCanvas(false);
          setInstructor(s.instructor);
          setPending({ deadlines: s.deadlines, undated: [], text: null });
        }}
      />

      <CanvasImport
        disabled={loading}
        onImported={(deadlines) => {
          setError("");
          setFromShared(null);
          setFromCanvas(true);
          setInstructor(null);
          setPending({ deadlines, undated: [], text: null });
        }}
      />

      {error && (
        <Notice tone="error" role="alert">
          <IconAlert />
          <span>{error}</span>
        </Notice>
      )}

      {isPhone && ready && <div className="phone-bar">{actions}</div>}
    </main>
  );
}

export default Upload;
