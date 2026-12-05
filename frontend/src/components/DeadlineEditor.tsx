import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CATEGORIES, type Category, type Deadline } from "../types";
import { isPersonal, itemName, normalizeCourse, PERSONAL_LABEL } from "../lib/courses";
import { afterMorph, morph, morphName } from "../lib/morph";
import { reveal } from "../lib/reveal";
import ValueRow from "./ValueRow";
import { WhenField } from "./DateField";
import { IconCap, IconCheck, IconPlus, IconTag, IconTrash, IconUser, IconWeight } from "./Icons";
import { Button, Dot, IconButton, Notice } from "./ui";

// One date, opened right where it sits on the calendar (issue #59, plus adding your own dates). A row in the list,
// Next up, or the "Add a deadline" button turns into this, Things-style: a big title, then quiet rows for course,
// when (day and time), category and weight; course and when open their picker in place. Never a popup.
// A saved one (it has an id): edit it, mark it done or not done, or delete it (or its whole course).
// A new one (no id): fill it in and add it. Choosing Personal as the course makes it a personal date.
// The parent's handlers save to Supabase and throw on failure; the error is shown here. The parent opens and closes
// it with a morph (lib/morph.ts): it shares its row's name, so it grows out of that row and shrinks back into it.

// The fields the user can edit. Only these are sent on save.
// A personal item comes back as { course: null, category: "personal", weight: null }.
export type DeadlineChanges = Pick<Deadline, "course" | "title" | "date" | "time" | "category" | "weight">;

type Props = {
  deadline: Deadline;
  // The user's courses, offered in the course picker
  courses: string[];
  courseColors: Record<string, string>;
  // Everything on the calendar, so the date picker can show how busy each day is
  deadlines: Deadline[];
  today: string;
  onClose: () => void;
  // Resolves to the saved deadline's id, so a new one can shrink into its new row
  onSave: (changes: DeadlineChanges) => Promise<string | undefined>;
  // Only for saved ones
  onDone?: () => Promise<void>;
  onDelete?: () => Promise<void>;
  // Saved school items: delete every date in this course at once. courseDates is how many there are
  // (this one included), so the choice is only offered when there's more than one.
  onDeleteCourse?: () => Promise<void>;
  courseDates?: number;
  // An exam's poll results (components/ExamPollCard.tsx)
  extra?: ReactNode;
};

type Fields = { course: string; title: string; date: string; time: string | null; category: Category; weight: string };
type Panel = "course" | "when";
type Problems = Partial<Record<"course" | "title" | "date" | "weight", string>>;

const TITLE_MAX = 200;
const label = (c: Category) => c.charAt(0).toUpperCase() + c.slice(1);

// What's wrong with each field, if anything
function check(fields: Fields, personal: boolean): Problems {
  const problems: Problems = {};
  if (!personal && !fields.course.trim()) problems.course = "Pick a course.";
  if (!fields.title.trim()) problems.title = "Give it a title.";
  if (!fields.date) problems.date = "Pick a date.";
  else {
    // A slip in the year (2072, 0027, last year) saves a deadline nobody will ever see again: it's off every list
    // and months from where the calendar opens
    const year = Number(fields.date.slice(0, fields.date.indexOf("-")));
    const thisYear = new Date().getFullYear();
    if (!(year >= thisYear - 1 && year <= thisYear + 2)) problems.date = `Check the year: ${year} isn't near ${thisYear}.`;
  }
  const weight = Number(fields.weight);
  if (!personal && fields.weight.trim() && (Number.isNaN(weight) || weight < 0 || weight > 100)) {
    problems.weight = "Weight must be between 0 and 100.";
  }
  return problems;
}

function DeadlineEditor({
  deadline,
  courses,
  courseColors,
  deadlines,
  today,
  onClose,
  onSave,
  onDone,
  onDelete,
  onDeleteCourse,
  courseDates = 0,
  extra,
}: Props) {
  const id = useId();
  const isNew = !deadline.id;
  const form = useRef<HTMLFormElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  // A new one with no course yet starts as school; Personal is one of the course picker's choices
  const [personal, setPersonal] = useState(isPersonal(deadline));
  const [fields, setFields] = useState<Fields>({
    course: deadline.course ?? "",
    title: deadline.title,
    date: deadline.date,
    // Saved times can come back as "17:00:00"
    time: deadline.time?.slice(0, 5) ?? null,
    // A personal item moved to a course starts as an assignment
    category: deadline.category === "personal" ? "assignment" : deadline.category,
    weight: deadline.weight == null ? "" : String(deadline.weight),
  });
  // Kept here so Mark done can flip its label while the list behind keeps this one in place until it closes
  const [done, setDoneHere] = useState(!!deadline.done);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<Problems>({});
  // Delete was pressed: the actions turn into "are you sure?" (and "just this one, or the whole course?")
  const [askDelete, setAskDelete] = useState(false);
  // "Delete all" was pressed: it sits right next to "Just this one", and a slip there would take the whole course
  // off the calendar, so it asks once more before deleting anything
  const [askCourse, setAskCourse] = useState(false);

  // Back into the row it came from. A new one that was just added goes into its new row instead: it takes that row's
  // name for the morph, and the Add button comes back on its own.
  function close(savedId?: string) {
    if (isNew && savedId) form.current?.style.setProperty("--morph", morphName(savedId));
    onClose();
  }

  // Opening: bring the whole editor into view in the same update that opens it, so the morph carries the scroll,
  // and put the cursor in the title. Phones only get the cursor for a new one, so opening a date to look at it
  // doesn't pop the keyboard. Once the morph is over it's brought into view again only if the page above moved it
  // meanwhile (a month grid turning to this deadline's month after opening it from the search), never because it
  // grew: a picker opened in that moment stays right where it was tapped.
  useLayoutEffect(() => {
    const el = form.current;
    if (!el) return;
    reveal(el);
    const placed = el.getBoundingClientRect().top + window.scrollY;
    afterMorph(() => {
      if (el.isConnected && Math.abs(el.getBoundingClientRect().top + window.scrollY - placed) >= 1) reveal(el);
    });
    if (isNew || window.matchMedia("(pointer: fine)").matches) {
      const input = titleInput.current;
      input?.focus({ preventScroll: true });
      input?.setSelectionRange(input.value.length, input.value.length);
    }
  }, [isNew]);

  // Delete asks first: bring the question and its buttons into view (they can land below the fold on a phone)
  const actions = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (askDelete && actions.current) reveal(actions.current);
  }, [askDelete, askCourse]);

  // Opening or closing a picker, or the delete question, changes the editor's size, so each is morphed like opening
  // the editor itself. Escape closes an open picker first, then backs out of deleting, then closes without saving
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || busy) return;
      if (panel) morph(() => setPanel(null));
      else if (askCourse) morph(() => setAskCourse(false));
      else if (askDelete) morph(() => setAskDelete(false));
      else close();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function update<K extends keyof Fields>(field: K, value: Fields[K]) {
    setFields((f) => ({ ...f, [field]: value }));
    setProblems((p) => ({ ...p, [field]: undefined }));
  }

  function toggle(which: Panel) {
    morph(() => setPanel((open) => (open === which ? null : which)));
  }

  // Run one Supabase action, disabling the buttons until it finishes and showing any error
  async function run(action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (busy) return;
    const found = check(fields, personal);
    setProblems(found);
    if (Object.values(found).some(Boolean)) {
      // The course is the one most often missing on a new one: open its picker right away
      if (found.course) morph(() => setPanel("course"));
      else if (found.title) titleInput.current?.focus();
      return;
    }
    const title = fields.title.trim();
    const changes: DeadlineChanges = personal
      ? { course: null, title, date: fields.date, time: fields.time, category: "personal", weight: null }
      : {
          course: normalizeCourse(fields.course),
          title,
          date: fields.date,
          time: fields.time,
          category: fields.category,
          weight: fields.weight.trim() ? Number(fields.weight) : null,
        };
    let savedId: string | undefined;
    const saved = await run(async () => {
      savedId = await onSave(changes);
    });
    if (saved) close(savedId);
  }

  // Uses the saved course, not the one being edited, since that's the course whose dates get deleted
  const canDeleteCourse = !!onDeleteCourse && !isPersonal(deadline) && courseDates > 1;
  const exam = !personal && (fields.category === "midterm" || fields.category === "final");
  const color = personal ? courseColors[PERSONAL_LABEL] : courseColors[normalizeCourse(fields.course)];

  return (
    <form
      ref={form}
      className="ed"
      style={{ "--c": color, "--morph": morphName(deadline.id) } as CSSProperties}
      aria-label={isNew ? "New deadline" : `Edit ${deadline.title}`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input
        ref={titleInput}
        className="ed-title"
        value={fields.title}
        placeholder="Title"
        aria-label="Title"
        aria-invalid={problems.title ? true : undefined}
        aria-describedby={problems.title ? `${id}-title-err` : undefined}
        maxLength={TITLE_MAX}
        enterKeyHint="done"
        onChange={(e) => update("title", e.target.value)}
      />
      {problems.title && (
        <p id={`${id}-title-err`} className="ed-error ed-title-error" role="alert">
          {problems.title}
        </p>
      )}

      <div className="ed-rows">
        <ValueRow
          icon={<IconCap size={16} />}
          label="Course"
          value={
            personal ? (
              <>
                <IconUser size={14} />
                {PERSONAL_LABEL}
              </>
            ) : fields.course.trim() ? (
              <>
                <Dot />
                {normalizeCourse(fields.course)}
              </>
            ) : (
              "Choose"
            )
          }
          empty={!personal && !fields.course.trim()}
          open={panel === "course"}
          onToggle={() => toggle("course")}
          error={problems.course}
        >
          <CoursePicker
            courses={courses}
            courseColors={courseColors}
            course={personal ? null : fields.course}
            onPick={(course) => {
              setPersonal(course === null);
              if (course !== null) update("course", course);
              setProblems((p) => ({ ...p, course: undefined }));
              morph(() => setPanel(null));
            }}
          />
        </ValueRow>

        <WhenField
          date={fields.date}
          time={fields.time}
          // An exam's time is when it starts; anything else school is when it's due
          word={personal ? null : exam ? "Starts" : "Due"}
          today={today}
          deadlines={deadlines}
          courseColors={courseColors}
          selfId={deadline.id}
          onDate={(date) => update("date", date)}
          onTime={(time) => update("time", time)}
          open={panel === "when"}
          onToggle={() => toggle("when")}
          error={problems.date}
        />

        {!personal && (
          <>
            <div className="vr vr-head vr-static ed-category" role="group" aria-labelledby={`${id}-cat`}>
              <span id={`${id}-cat`} className="vr-label">
                <IconTag size={16} />
                Category
              </span>
              <span className="ed-track">
                {CATEGORIES.map((category) => (
                  <button
                    key={category}
                    type="button"
                    className="chip"
                    aria-pressed={fields.category === category}
                    onClick={() => update("category", category)}
                  >
                    {label(category)}
                  </button>
                ))}
              </span>
            </div>

            <div className="vr">
              <label className="vr-head vr-static">
                <span className="vr-label">
                  <IconWeight size={16} />
                  Weight
                </span>
                <span className="ed-weight">
                  <input
                    className="ed-weight-input"
                    inputMode="decimal"
                    // Split weights have decimals (5% over 7 due dates is 0.71 each), so don't snap to whole numbers
                    value={fields.weight}
                    placeholder="Add"
                    aria-invalid={problems.weight ? true : undefined}
                    aria-describedby={problems.weight ? `${id}-weight-err` : undefined}
                    onChange={(e) => update("weight", e.target.value.replace(/[^\d.]/g, ""))}
                  />
                  {fields.weight.trim() && <span aria-hidden="true">%</span>}
                </span>
              </label>
              {problems.weight && (
                <p id={`${id}-weight-err`} className="ed-error" role="alert">
                  {problems.weight}
                </p>
              )}
            </div>
          </>
        )}
      </div>

      {extra && <div className="ed-extra">{extra}</div>}

      {/* Only parsed deadlines have a sentence from the syllabus */}
      {deadline.source_text && (
        <div className="ed-source">
          <Button variant="quiet" size="sm" aria-expanded={showSource} onClick={() => setShowSource(!showSource)}>
            {showSource ? "Hide extracted text" : "Show extracted text"}
          </Button>
          {showSource && (
            <figure className="quote mt-2">
              <figcaption>From the syllabus</figcaption>
              <blockquote>{deadline.source_text}</blockquote>
            </figure>
          )}
        </div>
      )}

      {error && (
        <Notice tone="error" className="ed-notice" role="alert">
          {error}
        </Notice>
      )}

      {askDelete && askCourse && canDeleteCourse && onDeleteCourse ? (
        <div ref={actions} className="ed-actions ed-confirm" role="group" aria-label="Delete the whole course">
          <p className="ed-confirm-text">
            Delete <strong>all {courseDates} {deadline.course} dates</strong>? The whole course comes off your calendar.
            This can't be undone.
          </p>
          <span className="flex-1" />
          <Button variant="quiet" disabled={busy} onClick={() => morph(() => setAskCourse(false))}>
            Back
          </Button>
          <Button variant="danger" disabled={busy} autoFocus onClick={() => run(onDeleteCourse)}>
            {busy ? "Deleting..." : `Yes, delete all ${courseDates}`}
          </Button>
        </div>
      ) : askDelete && onDelete ? (
        <div ref={actions} className="ed-actions ed-confirm" role="group" aria-label="Delete">
          <p className="ed-confirm-text">
            {canDeleteCourse ? (
              <>
                Delete just <strong>{deadline.title}</strong>, or all {courseDates} {deadline.course} dates? This can't
                be undone.
              </>
            ) : (
              <>
                Delete <strong>{deadline.title}</strong>? This can't be undone.
              </>
            )}
          </p>
          <span className="flex-1" />
          <Button variant="quiet" disabled={busy} onClick={() => morph(() => setAskDelete(false))}>
            Cancel
          </Button>
          {canDeleteCourse ? (
            <>
              <Button disabled={busy} onClick={() => run(onDelete)}>
                Just this one
              </Button>
              <Button variant="danger-text" disabled={busy} onClick={() => morph(() => setAskCourse(true))}>
                Delete all {courseDates}...
              </Button>
            </>
          ) : (
            <Button variant="danger" disabled={busy} autoFocus onClick={() => run(onDelete)}>
              {busy ? "Deleting..." : "Delete"}
            </Button>
          )}
        </div>
      ) : (
        <div className={`ed-actions${onDone ? " has-done" : ""}`}>
          {onDelete && (
            <IconButton
              label="Delete"
              title="Delete"
              className="ed-delete"
              disabled={busy}
              onClick={() =>
                morph(() => {
                  setError("");
                  setAskDelete(true);
                })
              }
            >
              <IconTrash size={18} />
            </IconButton>
          )}
          <span className="flex-1" />
          <Button variant="quiet" disabled={busy} onClick={() => close()}>
            Cancel
          </Button>
          {onDone && (
            <Button
              icon={<IconCheck />}
              disabled={busy}
              // Stays open, so edits made before ticking aren't lost
              onClick={() => run(onDone).then((ok) => ok && setDoneHere(!done))}
              // With its course, so a screen reader says which "Quiz 1" (#207)
              aria-label={`${done ? "Mark not done" : "Mark done"}: ${itemName(deadline)}`}
            >
              {done ? "Mark not done" : "Mark done"}
            </Button>
          )}
          <Button type="submit" variant="primary" icon={isNew ? <IconPlus /> : null} disabled={busy}>
            {busy ? "Saving..." : isNew ? "Add" : "Save"}
          </Button>
        </div>
      )}
    </form>
  );
}

// ---------- Course picker ----------
// Type to find one of your courses or add a new one (it's tidied to "CMPUT 174" as you go); Personal is last.

type PickerProps = {
  courses: string[];
  courseColors: Record<string, string>;
  // null while it's personal
  course: string | null;
  onPick: (course: string | null) => void;
};

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

function CoursePicker({ courses, courseColors, course, onPick }: PickerProps) {
  const [query, setQuery] = useState("");
  const typed = normalizeCourse(query);
  const matches = courses.filter((c) => squash(c).includes(squash(query)));
  const isNewCourse = !!typed && !courses.some((c) => squash(c) === squash(typed));
  const chosen = course === null ? null : normalizeCourse(course);

  return (
    <div className="cp">
      <div className="pick-type">
        <input
          className="pick-input"
          value={query}
          placeholder={courses.length ? "Find or add a course" : "Course code, like CMPUT 174"}
          aria-label="Course"
          maxLength={50}
          enterKeyHint="done"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (isNewCourse) onPick(typed);
            else if (matches[0]) onPick(matches[0]);
          }}
        />
      </div>
      <ul className="cp-list">
        {isNewCourse && (
          <li>
            <button type="button" className="cp-item" onClick={() => onPick(typed)}>
              <IconPlus size={14} />
              <span className="cp-name">Add {typed}</span>
            </button>
          </li>
        )}
        {matches.map((c) => (
          <li key={c}>
            <button
              type="button"
              className="cp-item"
              aria-pressed={chosen === c}
              style={{ "--c": courseColors[c] } as CSSProperties}
              onClick={() => onPick(c)}
            >
              <Dot />
              <span className="cp-name">{c}</span>
              {chosen === c && <IconCheck size={16} className="cp-check" />}
            </button>
          </li>
        ))}
        {/* Not a course: only you see it, and study buddy and the course library never do */}
        <li>
          <button type="button" className="cp-item" aria-pressed={course === null} onClick={() => onPick(null)}>
            <IconUser size={14} />
            <span className="cp-name">{PERSONAL_LABEL}</span>
            {course === null && <IconCheck size={16} className="cp-check" />}
          </button>
        </li>
      </ul>
    </div>
  );
}

export default DeadlineEditor;
