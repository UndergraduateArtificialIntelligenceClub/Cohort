import { useState, type CSSProperties } from "react";
import { Link } from "react-router";
import { MAX_COURSES, closeCourseCount, saveCourseCount, type CourseProgress } from "../lib/courseCount";
import type { Term } from "../lib/wrapped";
import { IconPlus, IconX } from "./Icons";

// "How many courses are you taking in Winter 2027?" and "2 of 5 Winter 2027 courses added". The rules and why are in
// lib/courseCount.ts. The picker is in the popup after a save (SavedPopup.tsx) and behind "Not 5?" on the card.

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Couldn't save that.");

// The numbers 1 to 7 as a row of chips. Saves the answer, then tells the parent.
export function CourseCountPicker({
  term,
  current,
  onSaved,
}: {
  term: Term;
  current: number | null;
  onSaved: (courses: number) => void;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");

  async function pick(courses: number) {
    if (busy !== null) return;
    setBusy(courses);
    setError("");
    try {
      await saveCourseCount(term.key, courses);
      onSaved(courses);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <fieldset className="course-count-pick">
      <legend className="font-medium">How many courses are you taking in {term.label}?</legend>
      <div className="chips mt-2">
        {Array.from({ length: MAX_COURSES }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            className="chip"
            aria-pressed={current === n}
            aria-label={n === MAX_COURSES ? `${n} or more` : String(n)}
            disabled={busy !== null}
            onClick={() => pick(n)}
          >
            {busy === n ? <span className="spinner" /> : n === MAX_COURSES ? `${n}+` : n}
          </button>
        ))}
      </div>
      {error && <p className="error-text mt-1">{error}</p>}
    </fieldset>
  );
}

// One bar per course: the added ones in their course color, the rest grey
export function CourseCountBar({ progress, courseColors }: { progress: CourseProgress; courseColors: Record<string, string> }) {
  const { goal, added } = progress;
  return (
    <div className="week-card-bar" aria-hidden="true">
      {Array.from({ length: Math.max(goal, added.length) }, (_, i) => (
        <span
          key={i}
          className={`term-tick${i < added.length ? " is-done" : ""}`}
          style={{ "--c": i < added.length ? courseColors[added[i]] : undefined } as CSSProperties}
        />
      ))}
    </div>
  );
}

// On the calendar until every course of the term is in. Calendar.tsx decides which term (openCourseCount()).
function CourseCountCard({
  progress,
  courseColors,
  onChanged,
}: {
  progress: CourseProgress;
  courseColors: Record<string, string>;
  onChanged: (term: string, courses: number) => void;
}) {
  const [closed, setClosed] = useState(false);
  const [changing, setChanging] = useState(false);
  if (closed) return null;
  const { term, goal, added } = progress;

  return (
    <section className="week-card course-count-card panel mb-4" aria-label={`Your ${term.label} courses`}>
      <div className="week-card-text">
        <p className="week-card-label">{term.label}</p>
        <p className="week-card-big">
          {added.length} of {goal} courses added
        </p>
      </div>
      <CourseCountBar progress={progress} courseColors={courseColors} />
      <div className="course-count-actions">
        <Link to="/upload" className="btn btn-sm btn-primary">
          <IconPlus size={15} />
          Add a course
        </Link>
        <button type="button" className="btn btn-sm btn-quiet" aria-expanded={changing} onClick={() => setChanging((c) => !c)}>
          Not {goal}?
        </button>
      </div>
      <button
        type="button"
        className="icon-btn"
        aria-label="Dismiss"
        onClick={() => {
          closeCourseCount(term.key);
          setClosed(true);
        }}
      >
        <IconX size={16} />
      </button>
      {changing && (
        <div className="course-count-change">
          <CourseCountPicker
            term={term}
            current={goal}
            onSaved={(courses) => {
              setChanging(false);
              onChanged(term.key, courses);
            }}
          />
        </div>
      )}
    </section>
  );
}

export default CourseCountCard;
