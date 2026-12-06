import { useEffect, useRef, useState, type CSSProperties } from "react";
import ColorPopover from "./ColorPopover";
import { IconCheck, IconChevronDown } from "./Icons";
import { CAMPUS_LABEL } from "../lib/campusDates";
import { PERSONAL_LABEL } from "../lib/courses";
import type { ColorChoices } from "../lib/courseColors";
import { toggleCourse, type Filters } from "../lib/filters";

// The Courses button on the Calendar (#79), in the calendar's toolbar on computers. It used to be a row of chips, one per course, which got long with
// five courses plus Personal and U of A dates, so it's one button now (the dropdown from Abdel's redesign, #136,
// in the current look). The button shows the first few course colors and how many things are hidden, so nobody
// thinks deadlines went missing. The list has your courses first, each with a box to show or hide it and a dot
// to change its color, then Personal and U of A dates under a line: they aren't courses and are always grey.
// The rules live in lib/filters.ts.
type Props = {
  courseColors: Record<string, string>; // every course, filtered or not, keyed by courseLabel
  colorChoices: ColorChoices; // course -> palette position (no Personal: it's always grey)
  filters: Filters;
  onChange: (update: (filters: Filters) => Filters) => void;
  onPickColor: (course: string, color: number) => void;
  // Open the list under the button's right edge (computers, where it sits at the calendar toolbar's right end)
  alignEnd?: boolean;
};

const courseVar = (color: string) => ({ "--c": color }) as CSSProperties;

// How many color dots the button shows before it stops
const BUTTON_DOTS = 4;

function CalendarFilters({ courseColors, colorChoices, filters, onChange, onPickColor, alignEnd = false }: Props) {
  const [open, setOpen] = useState(false);
  // The course whose color picker is open
  const [picking, setPicking] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dots = useRef<Record<string, HTMLButtonElement | null>>({});

  const courses = Object.entries(courseColors).filter(([course]) => course !== PERSONAL_LABEL);
  const hasPersonal = PERSONAL_LABEL in courseColors;
  // Only labels still on the calendar count, so a hidden course that was since deleted isn't "hidden" anymore
  const labels = [...Object.keys(courseColors), CAMPUS_LABEL];
  const hidden = labels.filter((label) => filters.hidden.includes(label)).length;

  // Escape or a click anywhere else closes the list (the color picker handles its own Escape first)
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && picking === null) {
        setOpen(false);
        button.current?.focus();
      }
    }
    function onPointerDown(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false);
        setPicking(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, picking]);

  function closePicker(refocus: boolean) {
    if (refocus && picking) dots.current[picking]?.focus();
    setPicking(null);
  }

  // One row: a box in the label's color, ticked while it's shown. Courses also get a dot to change their color.
  function row(label: string, color: string, canRecolor: boolean) {
    const shown = !filters.hidden.includes(label);
    return (
      <li key={label} className={`courses-row${shown ? "" : " is-hidden"}`} style={courseVar(color)}>
        <button
          type="button"
          className="courses-toggle"
          role="checkbox"
          aria-checked={shown}
          onClick={() => onChange((f) => toggleCourse(f, label))}
        >
          <span className="courses-check" aria-hidden="true">
            <IconCheck size={12} />
          </span>
          <span className="courses-name">{label}</span>
        </button>
        {canRecolor && (
          <button
            ref={(el) => {
              dots.current[label] = el;
            }}
            type="button"
            className="courses-color"
            title="Change color"
            aria-label={`Change the color for ${label}`}
            aria-haspopup="dialog"
            aria-expanded={picking === label}
            onClick={() => setPicking(picking === label ? null : label)}
          >
            <i className="dot" />
          </button>
        )}
        {picking === label && (
          <ColorPopover
            course={label}
            current={colorChoices[label]}
            onPick={(c) => {
              onPickColor(label, c);
              closePicker(true);
            }}
            onClose={closePicker}
          />
        )}
      </li>
    );
  }

  return (
    <div ref={ref} className="courses">
      <button
        ref={button}
        type="button"
        className="btn courses-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setPicking(null);
        }}
      >
        {courses.length > 0 && (
          <span className="courses-dots" aria-hidden="true">
            {courses.slice(0, BUTTON_DOTS).map(([course, color]) => (
              <i
                key={course}
                className={`dot${filters.hidden.includes(course) ? " is-off" : ""}`}
                style={courseVar(color)}
              />
            ))}
          </span>
        )}
        Courses
        {hidden > 0 && <span className="courses-hidden">{hidden} hidden</span>}
        <IconChevronDown size={14} className="courses-chevron" />
      </button>

      {open && (
        <div className={`courses-pop${alignEnd ? " is-end" : ""}`} role="dialog" aria-label="Courses">
          {courses.length > 0 ? (
            <ul className="courses-list">{courses.map(([course, color]) => row(course, color, true))}</ul>
          ) : (
            <p className="courses-empty">No courses yet. Upload a syllabus and its course shows up here.</p>
          )}
          {/* Not courses: personal events and the university's own dates (lib/campusDates.ts), both always grey */}
          <ul className="courses-list courses-other">
            {hasPersonal && row(PERSONAL_LABEL, courseColors[PERSONAL_LABEL], false)}
            {row(CAMPUS_LABEL, "var(--ink-3)", false)}
          </ul>
          {hidden > 0 && (
            <button
              type="button"
              className="courses-show-all"
              onClick={() => onChange((f) => ({ ...f, hidden: [] }))}
            >
              Show all
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default CalendarFilters;
