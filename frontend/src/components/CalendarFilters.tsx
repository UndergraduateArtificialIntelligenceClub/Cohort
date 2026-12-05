import { useEffect, useRef, useState, type CSSProperties } from "react";
import ColorPopover from "./ColorPopover";
import { CAMPUS_LABEL } from "../lib/campusDates";
import { IconCheck } from "./Icons";
import { PERSONAL_LABEL } from "../lib/courses";
import type { ColorChoices } from "../lib/courseColors";
import { toggleCourse, type Filters } from "../lib/filters";
import { Dot } from "./ui";

// The courses in Month view (#79), like Notion Calendar's calendar list. A small button shows each course's color
// (and how many are hidden); it opens a list where each course is a rounded square in its color, filled with a
// tick while it's shown, and its name. Tapping a row shows or hides it; the dot at the row's end changes its color.
// The last row shows or hides the U of A's own dates. The rules live in lib/filters.ts.
type Props = {
  courseColors: Record<string, string>; // every course, filtered or not, keyed by courseLabel
  colorChoices: ColorChoices; // course -> palette position (no Personal: it's always grey)
  filters: Filters;
  onChange: (update: (filters: Filters) => Filters) => void;
  onPickColor: (course: string, color: number) => void;
};

const courseVar = (color: string) => ({ "--c": color }) as CSSProperties;

// How many color dots the button shows before it stops
const BUTTON_DOTS = 4;

function CalendarFilters({ courseColors, colorChoices, filters, onChange, onPickColor }: Props) {
  const [open, setOpen] = useState(false);
  // The course whose color picker is open
  const [picking, setPicking] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const dots = useRef<Record<string, HTMLButtonElement | null>>({});
  const courses = Object.entries(courseColors);
  const hidden = courses.filter(([course]) => filters.hidden.includes(course)).length;
  const campusShown = !filters.hidden.includes(CAMPUS_LABEL);

  // Escape or a click anywhere else closes the list (the color picker handles its own Escape first)
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && picking === null) setOpen(false);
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

  return (
    <div ref={ref} className="courses">
      <button
        type="button"
        className="courses-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="courses-dots" aria-hidden="true">
          {courses.slice(0, BUTTON_DOTS).map(([course, color]) => (
            <Dot key={course} color={color} className={filters.hidden.includes(course) ? "is-off" : undefined} />
          ))}
        </span>
        Courses
        {hidden > 0 && <span className="courses-hidden">{hidden} hidden</span>}
      </button>

      {open && (
        <div className="courses-pop" role="dialog" aria-label="Courses">
          <ul className="courses-list">
            {courses.map(([course, color]) => {
              const shown = !filters.hidden.includes(course);
              return (
                <li key={course} className={`courses-row${shown ? "" : " is-hidden"}`} style={courseVar(color)}>
                  <button
                    type="button"
                    className="courses-toggle"
                    role="checkbox"
                    aria-checked={shown}
                    onClick={() => onChange((f) => toggleCourse(f, course))}
                  >
                    <span className="courses-check" aria-hidden="true">
                      <IconCheck size={12} />
                    </span>
                    <span className="courses-name">{course}</span>
                  </button>
                  {/* Personal is always grey, so it has no color to change */}
                  {course !== PERSONAL_LABEL && (
                    <button
                      ref={(el) => {
                        dots.current[course] = el;
                      }}
                      type="button"
                      className="courses-color"
                      title="Change color"
                      aria-label={`Change the color for ${course}`}
                      aria-haspopup="dialog"
                      aria-expanded={picking === course}
                      onClick={() => setPicking(picking === course ? null : course)}
                    >
                      <Dot />
                    </button>
                  )}
                  {picking === course && (
                    <ColorPopover
                      course={course}
                      current={colorChoices[course]}
                      onPick={(c) => {
                        onPickColor(course, c);
                        closePicker(true);
                      }}
                      onClose={closePicker}
                    />
                  )}
                </li>
              );
            })}
            {/* The university's own dates (lib/campusDates.ts): always grey, shown or hidden like a course */}
            <li className={`courses-row${campusShown ? "" : " is-hidden"}`} style={courseVar("var(--ink-3)")}>
              <button
                type="button"
                className="courses-toggle"
                role="checkbox"
                aria-checked={campusShown}
                onClick={() => onChange((f) => toggleCourse(f, CAMPUS_LABEL))}
              >
                <span className="courses-check" aria-hidden="true">
                  <IconCheck size={12} />
                </span>
                <span className="courses-name">{CAMPUS_LABEL}</span>
              </button>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}

export default CalendarFilters;
