import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { CATEGORIES, type Category, type Deadline, type DeadlineCategory, type UndatedItem } from "../types";
import { mentionsCourse, normalizeCourse, PERSONAL_LABEL } from "../lib/courses";
import { libraryCourses } from "../lib/library";
import type { EventCounts } from "../lib/metrics";
import { morph, morphName } from "../lib/morph";
import { bySchedule, longDate, timeLabel, todayISO } from "../lib/planner";
import DeadlineEditor, { type DeadlineChanges } from "./DeadlineEditor";
import { IconAlert, IconCap, IconCheck, IconChevronLeft, IconClock, IconPlus, IconUser, IconWeight, IconX } from "./Icons";
import { Button, IconButton, Notice, PageHead, PageTitle } from "./ui";

// The review after parsing (#29), right on the Upload page instead of in a popup: the page becomes the list of what
// was found, one course at a time, drawn like the calendar's List view (AgendaList.tsx). The course name is the
// heading and can be typed over; a row opens in place in the same editor the calendar uses (DeadlineEditor.tsx) to
// fix its title, course, date, time, category or weight; the x leaves it out (Undo brings it back); graded items
// with no date wait at the end of their course until given one. Nothing is saved here; Upload.tsx saves.

type Source = "syllabus" | "canvas" | "library";

type Props = {
  deadlines: Deadline[];
  undated: UndatedItem[];
  source: Source;
  // The syllabus that was read, to check a course name the student typed. null for Canvas and the library.
  syllabusText: string | null;
  // Share with classmates (#66). Only offered for your own syllabus: a library copy is already shared, and a Canvas
  // import would replace a fuller syllabus in the library (#62).
  share: boolean;
  onShare: (share: boolean) => void;
  // Upload.tsx is saving, or the save failed (the list stays, so pressing Add again retries)
  saving: boolean;
  error: string;
  // parsed: the deadlines kept, with their course's name as typed here. added: undated items the student gave a
  // date and anything moved to Personal, kept apart because those are theirs, not the syllabus's, so they aren't
  // shared to the course library. undated: every undated item of the courses being saved, dated or not, as the
  // syllabus gave it but under the course's name as typed here, so the course library can ask classmates about them
  // too (bug 44, #221). fixes: how much the student changed, for the parse quality numbers on /admin
  onDone: (parsed: Deadline[], added: Deadline[], undated: UndatedItem[], fixes: EventCounts) => void;
  onCancel: () => void;
};

// Same limit as the CHECK on shared_syllabi.course
const COURSE_MAX = 50;

const NAMES: Record<Category, [string, string]> = {
  assignment: ["assignment", "assignments"],
  lab: ["lab", "labs"],
  quiz: ["quiz", "quizzes"],
  midterm: ["midterm", "midterms"],
  final: ["final", "finals"],
  other: ["other", "others"],
};

const HEADINGS: Record<Source, string> = {
  syllabus: "Found in your syllabus",
  canvas: "Found in Canvas",
  library: "From the course library",
};

// A course as found, and its name as the student has it now. Items point at it by id, so typing in the name never
// moves them around, and the "renamed" count can compare against what the parser said.
type Course = { id: string; found: string; name: string };

// One thing found. id is only for the list, the editor and its morph; it's never saved.
type Item = {
  id: string;
  courseId: string | null; // null: moved to Personal in the editor
  title: string;
  date: string; // "" for an undated item nobody has given a date yet
  time: string | null;
  category: DeadlineCategory;
  weight: number | null;
  source_text: string | null;
  undated: boolean; // the syllabus gave no date, so any date it has is the student's
  removed: boolean;
};

function start(deadlines: Deadline[], undated: UndatedItem[]): { courses: Course[]; items: Item[] } {
  const courses: Course[] = [];
  const courseId = (raw: string) => {
    const name = normalizeCourse(raw);
    let course = courses.find((c) => c.found === name);
    if (!course) {
      course = { id: `c${courses.length}`, found: name, name };
      courses.push(course);
    }
    return course.id;
  };
  const items: Item[] = [
    ...deadlines.map((d, i) => ({
      id: `review-${i}`,
      courseId: d.course === null ? null : courseId(d.course),
      title: d.title,
      date: d.date,
      time: d.time?.slice(0, 5) ?? null,
      category: d.category,
      weight: d.weight ?? null,
      source_text: d.source_text,
      undated: false,
      removed: false,
    })),
    ...undated.map((u, i) => ({
      id: `review-undated-${i}`,
      courseId: courseId(u.course),
      title: u.title,
      date: "",
      time: null,
      category: u.category,
      weight: u.weight ?? null,
      source_text: u.source_text,
      undated: true,
      removed: false,
    })),
  ];
  return { courses, items };
}

const isKept = (it: Item) => !it.removed && it.date !== "";
const plural = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`;
// 6.666... (a third of 20%) shows as 6.7%
const percent = (weight: number) => `${Math.round(weight * 10) / 10}%`;

// "4 labs · 1 midterm · 1 final", in the app's usual category order
function countLine(items: Item[]): string {
  return CATEGORIES.flatMap((c) => {
    const n = items.filter((x) => x.category === c).length;
    return n ? [plural(n, NAMES[c])] : [];
  }).join(" · ");
}

function ReviewList({ deadlines, undated, source, syllabusText, share, onShare, saving, error, onDone, onCancel }: Props) {
  const id = useId();
  const [initial] = useState(() => start(deadlines, undated));
  const [courses, setCourses] = useState(initial.courses);
  const [items, setItems] = useState(initial.items);
  // The row open in the editor, by item id
  const [editing, setEditing] = useState<string | null>(null);
  // A course that can't be saved as named ("Give it a name"), by course id
  const [problem, setProblem] = useState<{ course: string; text: string } | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const today = todayISO();

  // The page just turned into the review: start screen readers and the keyboard at its heading
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  // Course name suggestions are a bonus: if the library can't be reached, the name box just has none
  useEffect(() => {
    let live = true;
    libraryCourses()
      .then((found) => live && setSuggestions(found))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const nameOf = (courseId: string | null) =>
    courseId === null ? null : normalizeCourse(courses.find((c) => c.id === courseId)?.name ?? "");

  // What gets saved for one item: never the review's own id
  const toDeadline = (it: Item): Deadline => {
    const course = nameOf(it.courseId);
    return course === null
      ? { course: null, title: it.title, date: it.date, time: it.time, category: "personal", source_text: it.source_text, weight: null }
      : { course, title: it.title, date: it.date, time: it.time, category: it.category, source_text: it.source_text, weight: it.weight };
  };

  // Each course with its items: the dated ones in calendar order, then the undated ones. Personal comes last.
  const byDate = (a: Item, b: Item) =>
    a.date === "" || b.date === "" ? Number(a.date === "") - Number(b.date === "") : bySchedule(toDeadline(a), toDeadline(b));
  const groups = [...courses.map((c) => ({ course: c as Course | null, key: c.id })), { course: null, key: "personal" }]
    .map(({ course, key }) => ({ course, key, items: items.filter((it) => it.courseId === (course?.id ?? null)).sort(byDate) }))
    .filter((g) => g.items.length > 0);

  const total = items.filter(isKept).length;

  function update(itemId: string, change: Partial<Item>) {
    setItems((all) => all.map((it) => (it.id === itemId ? { ...it, ...change } : it)));
  }

  function open(itemId: string | null) {
    morph(() => setEditing(itemId), itemId ? "open" : "close");
  }

  // The editor's Save: the course it names may be one already here, a new one, or Personal (null)
  async function applyEdit(itemId: string, changes: DeadlineChanges): Promise<undefined> {
    let courseId: string | null = null;
    if (changes.course !== null) {
      const name = normalizeCourse(changes.course);
      const same = courses.find((c) => normalizeCourse(c.name) === name);
      if (same) courseId = same.id;
      else {
        courseId = `c${courses.length}`;
        setCourses([...courses, { id: courseId, found: name, name }]);
      }
    }
    update(itemId, {
      courseId,
      title: changes.title,
      date: changes.date,
      time: changes.time ?? null,
      category: changes.category,
      weight: changes.weight ?? null,
      removed: false,
    });
    return undefined;
  }

  function confirm() {
    const named = courses.filter((c) => items.some((it) => it.courseId === c.id && isKept(it)));
    for (const c of named) {
      const name = normalizeCourse(c.name);
      const text = !name
        ? "Give this course a name."
        : name.length > COURSE_MAX
          ? "That's too long for a course name."
          : null;
      if (text) {
        setProblem({ course: c.id, text });
        document.getElementById(`${id}-${c.id}`)?.focus();
        return;
      }
    }
    const kept = items.filter(isKept);
    // Personal items and dates the student gave are theirs, not the syllabus's, so they stay out of the library
    const theirs = (it: Item) => it.undated || it.courseId === null;
    const added = kept.filter(theirs);
    const stillUndated = items.flatMap((it) => {
      const course = nameOf(it.courseId);
      const u = it.undated && !it.removed && course ? undated[Number(it.id.slice("review-undated-".length))] : undefined;
      return u && course ? [{ ...u, course }] : [];
    });
    onDone(
      kept.filter((it) => !theirs(it)).map(toDeadline),
      added.map(toDeadline),
      stillUndated,
      {
        found: deadlines.length,
        undated: undated.length,
        removed: items.filter((it) => it.removed && !it.undated).length,
        renamed: named.filter((c) => normalizeCourse(c.name) !== c.found).length,
        added: added.filter((it) => it.undated).length,
      }
    );
  }

  const head = (title: string) => (
    <PageHead className="review-head">
      <IconButton label="Start over" title="Start over" className="review-back" disabled={saving} onClick={onCancel}>
        <IconChevronLeft size={22} />
      </IconButton>
      <PageTitle ref={heading} tabIndex={-1} className="review-title">
        {title}
      </PageTitle>
    </PageHead>
  );

  if (items.length === 0) {
    return (
      <div className="review-empty">
        {head("No deadlines found")}
        {source === "syllabus" && <p className="muted">Is this a course syllabus?</p>}
        <Button variant="primary" size="lg" onClick={onCancel}>
          Try another
        </Button>
      </div>
    );
  }

  const editingItem = items.find((it) => it.id === editing);
  // Every course in this review, for the editor's course picker (moving one to another course, or a new one)
  const courseNames = [...new Set(courses.map((c) => normalizeCourse(c.name)).filter(Boolean))];

  return (
    <div className="review">
      {head(HEADINGS[source])}

      <datalist id={`${id}-courses`}>
        {suggestions.map((course) => (
          <option key={course} value={course} />
        ))}
      </datalist>

      <div className="agenda review-list">
        {groups.map(({ course, key, items: list }) => {
          const kept = list.filter(isKept);
          const school = kept.filter((it) => it.category !== "personal");
          // Undated items count toward the total even without a date: they're still part of the grade
          const weights = list.filter((it) => it.undated || !it.removed).map((it) => it.weight);
          const sum = weights.reduce<number>((s, w) => s + (w ?? 0), 0);
          // A check mark when it adds up to exactly 100%, as reassurance that everything was found. Anything else
          // shows nothing: a gap usually comes from split weights or best-of-N grading, which the student can't act
          // on. Split weights are rounded (5% over 7 dates is 0.71 each), so 99.97% counts as 100.
          const complete = weights.some((w) => w != null) && Math.round(sum * 10) / 10 === 100;
          const allPast = kept.length > 0 && kept.every((it) => it.date < today);
          const name = course ? normalizeCourse(course.name) : "";
          // Soft warning only: a typo is likely, but the syllabus could spell the code some other way
          const notInSyllabus =
            !!course && !!syllabusText && !!name && name !== course.found && !mentionsCourse(syllabusText, name);
          const nameError = course && problem?.course === course.id ? problem.text : null;
          const inputId = course ? `${id}-${course.id}` : undefined;

          return (
            <section key={key} className="ag-sec review-course" aria-label={course ? name || "Course" : PERSONAL_LABEL}>
              <div className="review-name-row">
                {course ? (
                  <>
                    <IconCap size={18} />
                    <input
                      id={inputId}
                      className="review-name"
                      value={course.name}
                      list={`${id}-courses`}
                      aria-label="Course name"
                      title="Course name"
                      placeholder="Course code, like CMPUT 174"
                      maxLength={COURSE_MAX}
                      enterKeyHint="done"
                      disabled={saving}
                      aria-invalid={nameError ? true : undefined}
                      aria-describedby={nameError ? `${inputId}-err` : undefined}
                      onChange={(e) => {
                        const value = e.target.value;
                        setCourses((all) => all.map((c) => (c.id === course.id ? { ...c, name: value } : c)));
                        if (nameError) setProblem(null);
                      }}
                      // Show the name the way it will be saved ("cmput174" -> "CMPUT 174")
                      onBlur={(e) => {
                        const value = normalizeCourse(e.target.value);
                        setCourses((all) => all.map((c) => (c.id === course.id ? { ...c, name: value } : c)));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
                      }}
                    />
                  </>
                ) : (
                  <>
                    <IconUser size={18} />
                    <h2 className="review-name">{PERSONAL_LABEL}</h2>
                  </>
                )}
              </div>
              {nameError && (
                <p id={`${inputId}-err`} className="ed-error review-name-error" role="alert">
                  {nameError}
                </p>
              )}

              {(school.length > 0 || complete) && (
                <p className="review-sum">
                  {school.length > 0 && <span>{countLine(school)}</span>}
                  {complete && (
                    <span className="review-full" title="Weights add up to 100% of the grade">
                      <IconCheck size={14} />
                      100%<span className="sr-only"> of the grade found</span>
                    </span>
                  )}
                </p>
              )}
              {notInSyllabus && (
                <p className="review-warn">
                  <IconAlert size={15} />"{name}" isn't in the syllabus. Check the course code.
                </p>
              )}
              {allPast && (
                <p className="review-warn">
                  <IconAlert size={15} />
                  These dates have passed. Is this an old syllabus?
                </p>
              )}

              <ul className="ag-list review-rows">
                {list.map((it) =>
                  it.id === editing && editingItem ? (
                    <li key={it.id} className="ag-edit">
                      <DeadlineEditor
                        key={it.id}
                        deadline={{ ...toDeadline(it), id: it.id }}
                        courses={courseNames}
                        // Colors are given out once the courses are on the calendar, so none here yet
                        courseColors={{}}
                        deadlines={items.filter(isKept).map((x) => ({ ...toDeadline(x), id: x.id }))}
                        today={today}
                        onClose={() => open(null)}
                        onSave={(changes) => applyEdit(it.id, changes)}
                      />
                    </li>
                  ) : (
                    <Row
                      key={it.id}
                      item={it}
                      disabled={saving}
                      onOpen={() => open(it.id)}
                      onRemove={(removed) => update(it.id, { removed })}
                    />
                  )
                )}
              </ul>
            </section>
          );
        })}
      </div>

      {source === "syllabus" && (
        <label className="option review-share">
          <input type="checkbox" checked={share} disabled={saving} onChange={(e) => onShare(e.target.checked)} />
          <span>
            <span className="option-label">Share with classmates</span>
            <span className="muted">Your name and email are never shown.</span>
          </span>
        </label>
      )}

      {/* Out of the way while a row is open: the editor's own Save comes first, so no edit is left behind */}
      {!editing && (
        <div className="review-bar">
          {error && (
            <Notice tone="error" role="alert">
              <IconAlert />
              <span>{error}</span>
            </Notice>
          )}
          <Button
            variant="primary"
            size="lg"
            className="review-add"
            icon={<IconCheck />}
            loading={saving}
            disabled={total === 0}
            onClick={confirm}
          >
            {saving ? "Adding to calendar" : total === 0 ? "Nothing to add" : `Add ${total} to calendar`}
          </Button>
        </div>
      )}
    </div>
  );
}

type RowProps = {
  item: Item;
  disabled: boolean;
  onOpen: () => void;
  onRemove: (removed: boolean) => void;
};

// One thing found, like a calendar row: the title, then the date, a clock and the time, a scale and the weight.
// Tapping it opens it in the editor. An undated one says so and waits for a date (+); it isn't added without one.
function Row({ item: it, disabled, onOpen, onRemove }: RowProps) {
  const noDate = it.date === "";
  return (
    <li
      className={`ag-row review-row${it.removed ? " is-removed" : ""}${noDate ? " is-undated" : ""}`}
      style={{ "--morph": morphName(it.id) } as CSSProperties}
    >
      <button
        type="button"
        className="ag-main"
        data-opens={it.id}
        disabled={disabled || it.removed}
        onClick={onOpen}
      >
        <span className="ag-title">{it.title}</span>
        <span className="ag-meta">
          {noDate ? (
            <span className="review-nodate">{it.category === "final" ? "No date yet" : "No date"}</span>
          ) : (
            <span>{longDate(it.date)}</span>
          )}
          {it.time && (
            <span className="ag-time">
              <IconClock size={13} />
              {timeLabel(it.time)}
            </span>
          )}
          {it.weight != null && (
            <span className="ag-time" title={`${percent(it.weight)} of your grade`}>
              <IconWeight size={13} />
              {percent(it.weight)}
              <span className="sr-only"> of grade</span>
            </span>
          )}
        </span>
      </button>
      {it.removed ? (
        <Button
          variant="quiet"
          size="sm"
          className="review-undo"
          aria-label={`Undo leaving out ${it.title}`}
          disabled={disabled}
          onClick={() => onRemove(false)}
        >
          Undo
        </Button>
      ) : noDate ? (
        <IconButton
          label={`Add a date for ${it.title}`}
          title="Add a date"
          className="review-act"
          disabled={disabled}
          onClick={onOpen}
        >
          <IconPlus size={18} />
        </IconButton>
      ) : (
        <IconButton
          label={`Leave out ${it.title}`}
          title="Leave out"
          className="review-act"
          disabled={disabled}
          onClick={() => onRemove(true)}
        >
          <IconX size={18} />
        </IconButton>
      )}
    </li>
  );
}

export default ReviewList;
