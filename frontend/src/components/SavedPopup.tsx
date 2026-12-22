import { useEffect, useState } from "react";
import { PERSONAL_LABEL } from "../lib/courses";
import { markAsked, turnOnNotifications, usePushStatus, wasAsked } from "../lib/notifications";
import { courseShare, loadPublicCourse } from "../lib/courseLink";
import type { Term } from "../lib/wrapped";
import { CourseCountBar, CourseCountPicker } from "./CourseCount";
import { IconBell, IconCheck, IconPlus, IconShare } from "./Icons";
import InstallSteps from "./InstallSteps";
import ShareLink from "./ShareLink";
import Sheet from "./Sheet";

// What the Upload page just saved. It rides along in the router's state to the calendar, which shows this popup.
export type SavedSummary = {
  courses: string[]; // the courses in what was saved, e.g. ["CMPUT 174"]
  added: number; // how many deadlines were new (ones already on the calendar are skipped when saving)
  newIds?: string[]; // which ones, so they can drop onto the calendar one by one (Calendar.tsx)
  note: string | null; // why it isn't in the course library, when that needs saying (lib/library.ts)
  // The saved courses the library has, so their links can be sent to the class (lib/courseLink.ts)
  inLibrary?: string[];
  term?: string; // the term the save was mostly for ("2027-winter", termOfSave() in lib/courseCount.ts)
};

// How many of the term's courses are in, worked out by Calendar.tsx. goal is null until they've said how many
// they take, and then the popup asks. Left out when there's nothing to say (no term, an old term, or the
// course count isn't switched on yet).
export type SavedCourseCount = { term: Term; goal: number | null; added: string[] };

type Props = {
  saved: SavedSummary;
  courseCount?: SavedCourseCount;
  courseColors?: Record<string, string>;
  onCourseCount?: (term: string, courses: number) => void; // they picked a number
  onAddAnother: () => void; // back to Upload for the next course
  onClose: () => void;
};

function heading({ courses: all, added }: SavedSummary): string {
  // Personal is only there so a hidden Personal filter is turned back on (the calendar import), not a course
  const courses = all.filter((c) => c !== PERSONAL_LABEL);
  if (added === 0) return "Already on your calendar";
  if (courses.length === 1) return `${courses[0]} added`;
  if (courses.length > 1) return `${courses.length} courses added`;
  return "Added to your calendar";
}

// The number of new deadlines counts up from 0 as the popup opens, right after they've dropped onto the
// calendar behind it. Straight to the number with reduced motion.
function useCountUp(target: number, ms = 700): number {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (target === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      // Fast at first, easing into the final number
      setShown(Math.round(target * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return target === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? target : shown;
}

// Shown on the calendar right after an upload is saved: what was added, and a nudge to add the next course
// while the student is at it (most have 4 or 5, and a calendar with one course isn't worth coming back to).
// It's also the one moment Cohort asks to turn on deadline reminders: the first time only, and only if they're
// off (see "Asking to turn them on" in lib/notifications.ts).
function SavedPopup({ saved, courseCount, courseColors = {}, onCourseCount, onAddAnother, onClose }: Props) {
  const status = usePushStatus();
  // Decided once, when the popup opens, so the question doesn't vanish under their thumb once it's marked
  const [asking] = useState(() => !wasAsked("deadlines"));
  const [busy, setBusy] = useState(false);
  // They turned reminders on from this popup, so say it worked
  const [turnedOn, setTurnedOn] = useState(false);
  const [error, setError] = useState("");
  const [showSteps, setShowSteps] = useState(false);

  useEffect(() => {
    // Only counts as asked if the question could be shown. On a browser still working out its status, or one
    // that can't do notifications at all, there was nothing to answer.
    if (asking && (status === "off" || status === "install-first")) markAsked("deadlines");
  }, [asking, status]);

  async function turnOn() {
    setBusy(true);
    setError("");
    try {
      // "blocked" if they said no to the browser's question: the question just goes away
      if ((await turnOnNotifications()) === "on") setTurnedOn(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't turn on notifications.");
    } finally {
      setBusy(false);
    }
  }

  const { added, note } = saved;
  // The moment to pass it on: they've just put a course in, and the rest of the class still has to. Only courses
  // whose link really opens are offered (one shared before course links existed has none, and so does every course
  // until the migration has run), so each is checked first. A failed check just offers nothing.
  const [toShare, setToShare] = useState<string[]>([]);
  const wanted = (saved.inLibrary ?? []).slice(0, 3).join("|");
  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    Promise.all(wanted.split("|").map((course) => loadPublicCourse(course).then((found) => (found ? course : null), () => null))).then(
      (courses) => !stale && setToShare(courses.flatMap((c) => (c ? [c] : [])))
    );
    return () => {
      stale = true;
    };
  }, [wanted]);
  const counted = useCountUp(added);
  // Every course of the term is in: no more nudging toward the next one
  const allIn = !!courseCount && courseCount.goal !== null && courseCount.added.length >= courseCount.goal;
  return (
    <Sheet title={heading(saved)} onClose={onClose}>
      <p className="text-ink-2">
        {added === 0 ? (
          "Those dates were saved before, so nothing changed."
        ) : (
          <>
            <strong className="tabular text-ink">{counted}</strong> {added === 1 ? "deadline is" : "deadlines are"} on your
            calendar.{added > 1 && ` That's ${added} you won't miss.`}
          </>
        )}
        {!courseCount && " Add your next course?"}
      </p>
      {note && <p className="muted mt-2 text-sm">{note}</p>}

      {courseCount && courseCount.goal === null && onCourseCount && (
        <div className="mt-4">
          <CourseCountPicker
            term={courseCount.term}
            current={null}
            onSaved={(courses) => onCourseCount(courseCount.term.key, courses)}
          />
        </div>
      )}
      {courseCount && courseCount.goal !== null && (
        <div className="saved-course-count mt-4">
          <p className="text-ink-2">
            {allIn ? (
              <>
                That's all <strong className="text-ink">{courseCount.goal}</strong> of your {courseCount.term.label} courses.
              </>
            ) : (
              <>
                <strong className="tabular text-ink">
                  {courseCount.added.length} of {courseCount.goal}
                </strong>{" "}
                {courseCount.term.label} courses added. Add your next one?
              </>
            )}
          </p>
          <CourseCountBar
            progress={{ term: courseCount.term, goal: courseCount.goal, added: courseCount.added }}
            courseColors={courseColors}
          />
        </div>
      )}

      {toShare.length > 0 && (
        <div className="saved-share" role="region" aria-label="Send it to your class">
          <p className="font-medium">Your class needs these dates too.</p>
          <p className="muted text-sm">
            Send the link and anyone in {toShare.length === 1 ? toShare[0] : "the course"} gets every deadline in one tap. No
            typing, no syllabus hunting.
          </p>
          <div className="saved-share-actions">
            {toShare.map((course) => (
              <ShareLink key={course} share={courseShare(course)} className="btn btn-sm" inline>
                <IconShare size={14} /> Send {course}
              </ShareLink>
            ))}
          </div>
        </div>
      )}

      {asking && (status === "off" || status === "install-first") && (
        <div className="notice notice-info mt-4" role="region" aria-label="Reminders">
          <IconBell className="text-accent" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Want a reminder before things are due?</p>
            <p className="muted text-sm">
              {status === "install-first"
                ? "On iPhone and iPad, add Cohort to your Home Screen first, then turn reminders on there."
                : "The evening before each deadline, and 3 days before exams and anything worth 15% or more."}
            </p>
            {error && <p className="error-text mt-1">{error}</p>}
            {status === "install-first" ? (
              <button type="button" className="btn btn-sm mt-2" onClick={() => setShowSteps(true)}>
                Show me how
              </button>
            ) : (
              <button type="button" className="btn btn-sm mt-2" disabled={busy} onClick={turnOn}>
                {busy && <span className="spinner" />}
                Turn on reminders
              </button>
            )}
          </div>
        </div>
      )}
      {turnedOn && status === "on" && (
        <p className="notice notice-info mt-4">
          <IconCheck className="text-accent" />
          Reminders are on for this device.
        </p>
      )}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {allIn ? (
          <>
            <button type="button" className="btn btn-quiet" onClick={onAddAnother}>
              <IconPlus />
              Add another
            </button>
            <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
              See my calendar
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              See my calendar
            </button>
            <button type="button" className="btn btn-primary" onClick={onAddAnother} autoFocus>
              <IconPlus />
              Add your next course
            </button>
          </>
        )}
      </div>
      {showSteps && <InstallSteps onClose={() => setShowSteps(false)} />}
    </Sheet>
  );
}

export default SavedPopup;
