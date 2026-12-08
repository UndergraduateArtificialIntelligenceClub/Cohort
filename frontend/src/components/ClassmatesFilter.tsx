import { useEffect, useRef, useState, type CSSProperties } from "react";
import { IconCheck, IconChevronDown } from "./Icons";

// The button at the top of the Classmates list that shows one course's chats, or only Friends, or everyone
// (pages/StudyBuddy.tsx). It stays pinned while the list scrolls, so you can switch from anywhere in a long list.
// One button with a list, like the Calendar's Courses button (CalendarFilters.tsx), not a chip per course, which
// got long. Each course says how many buddies you have in it and gets a dot when something in it is new. While a
// filter is hiding something new, the button shows that dot too, so a filter never hides a message.

export type FilterOption = {
  key: string;
  label: string;
  // The course's color on the calendar. Friends has none.
  color?: string;
  // Buddies in the course, or friends
  people: number;
  // An unread chat or a group invitation
  unread: boolean;
};

type Props = {
  courses: FilterOption[];
  // Under a line, since friends aren't a course. Null when there are none.
  friends: FilterOption | null;
  // null: everyone
  value: string | null;
  onChange: (value: string | null) => void;
};

const courseVar = (color: string) => ({ "--c": color }) as CSSProperties;

// How many course colors the button shows while it's on everyone
const BUTTON_DOTS = 4;

function ClassmatesFilter({ courses, friends, value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const options = friends ? [...courses, friends] : courses;
  const picked = options.find((option) => option.key === value) ?? null;
  const hiddenNew = picked !== null && options.some((option) => option.key !== picked.key && option.unread);

  // Escape or a click anywhere else closes the list
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    }
    function onPointerDown(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  function pick(next: string | null) {
    setOpen(false);
    button.current?.focus();
    onChange(next);
  }

  function row(key: string | null, label: string, option?: FilterOption) {
    const on = key === value;
    const noun = option === friends ? ["friend", "friends"] : ["buddy", "buddies"];
    return (
      <li key={key ?? "everyone"} className="courses-row" style={option?.color ? courseVar(option.color) : undefined}>
        <button type="button" className="courses-toggle" aria-pressed={on} onClick={() => pick(key)}>
          <span className="classmates-pick-tick" aria-hidden="true">
            {on && <IconCheck size={14} />}
          </span>
          <span className="classmates-pick-swatch" aria-hidden="true">
            {option?.color && <i className="dot" />}
          </span>
          <span className="courses-name">{label}</span>
          {option && option.people > 0 && (
            <span className="classmates-pick-count">
              {option.people}
              <span className="sr-only"> {option.people === 1 ? noun[0] : noun[1]}</span>
            </span>
          )}
          {option?.unread && (
            <span className="unread-dot">
              <span className="sr-only">, something new</span>
            </span>
          )}
        </button>
      </li>
    );
  }

  const dots = picked ? (picked.color ? [picked.color] : []) : courses.slice(0, BUTTON_DOTS).map((course) => course.color);

  return (
    <div ref={ref} className="courses">
      <button
        ref={button}
        type="button"
        className="btn courses-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="classmates-filter-lead">Show</span>
        {dots.length > 0 && (
          <span className="courses-dots" aria-hidden="true">
            {dots.map((color, i) => (
              <i key={i} className="dot" style={color ? courseVar(color) : undefined} />
            ))}
          </span>
        )}
        {picked?.label ?? "Everyone"}
        {hiddenNew && (
          <span className="unread-dot">
            <span className="sr-only">, something new in another list</span>
          </span>
        )}
        <IconChevronDown size={14} className="courses-chevron" />
      </button>

      {open && (
        <div className="courses-pop" role="dialog" aria-label="Show chats from">
          <ul className="courses-list">
            {row(null, "Everyone")}
            {courses.map((course) => row(course.key, course.label, course))}
          </ul>
          {friends && <ul className="courses-list courses-other">{row(friends.key, friends.label, friends)}</ul>}
        </div>
      )}
    </div>
  );
}

export default ClassmatesFilter;
