import { useEffect, useState, type CSSProperties } from "react";
import { PALETTE } from "../lib/courseColors";
import { todayISO } from "../lib/planner";
import { IconCheck, IconFile } from "./Icons";

// The login page's demo: lines of a sample syllabus are read one at a time and land on this month's calendar.
// It's drawn with the app's own pieces (a .panel, the calendar's .ev-pill events, course colors from PALETTE), so
// what someone sees before signing in is what they get after. Only for show: screen readers skip it.

const ITEMS = [
  { course: "CMPUT 174", title: "Assignment 2", day: 6, color: 0 },
  { course: "MATH 125", title: "Quiz 3", day: 9, color: 3 },
  { course: "BIOL 107", title: "Lab report", day: 14, color: 2 },
  { course: "CMPUT 174", title: "Midterm", day: 20, color: 0 },
  { course: "ECON 101", title: "Problem set 4", day: 24, color: 1 },
];
const STEP_MS = 1100;
// One step per line, then hold on the finished calendar for a few beats before starting over
const LOOP = ITEMS.length + 4;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const courseVar = (color: number) => ({ "--c": PALETTE[color].hex }) as CSSProperties;

function LoginDemo() {
  const [reduce] = useState(prefersReducedMotion);
  const [step, setStep] = useState(reduce ? ITEMS.length : 0);

  useEffect(() => {
    if (reduce) return;
    const timer = setInterval(() => setStep((s) => (s + 1) % LOOP), STEP_MS);
    return () => clearInterval(timer);
  }, [reduce]);

  const [year, month, today] = todayISO().split("-").map(Number);
  const first = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const daysBefore = new Date(year, month - 1, 0).getDate();
  const monthName = first.toLocaleDateString(undefined, { month: "long" });
  const monthShort = first.toLocaleDateString(undefined, { month: "short" });
  const placed = Math.min(step, ITEMS.length);
  const reading = step < ITEMS.length ? ITEMS[step] : null;

  // Whole weeks, like the real calendar: the days before the 1st and after the last are the months next door
  const lead = first.getDay();
  const cells = Array.from({ length: Math.ceil((lead + daysInMonth) / 7) * 7 }, (_, i) => {
    const day = i - lead + 1;
    if (day < 1) return { day: daysBefore + day, outside: true };
    if (day > daysInMonth) return { day: day - daysInMonth, outside: true };
    return { day, outside: false };
  });

  return (
    <div className="panel login-demo" aria-hidden="true">
      {/* The syllabus being read: the line it's on, then "5 deadlines added" */}
      <div className="login-demo-read">
        <span className="login-demo-file">
          <IconFile size={14} />
          syllabus.pdf
        </span>
        {reading ? (
          // The key restarts the fade for each new line
          <span key={step} className="login-demo-line">
            <mark>
              {reading.course} · {reading.title}, {monthShort} {reading.day}
            </mark>
          </span>
        ) : (
          <span className="login-demo-line is-done">
            <IconCheck size={14} />
            {ITEMS.length} deadlines added
          </span>
        )}
        <span className="login-demo-count tabular">
          {placed} of {ITEMS.length}
        </span>
      </div>

      <p className="login-demo-month">
        {monthName} <span>{year}</span>
      </p>
      <div className="login-demo-grid">
        {WEEKDAYS.map((w) => (
          <span key={w} className="login-demo-weekday">
            {w}
          </span>
        ))}
        {cells.map(({ day, outside }, i) => {
          const k = outside ? -1 : ITEMS.findIndex((item) => item.day === day);
          const on = k >= 0 && k < placed;
          // The one that just landed pops in
          const isNew = on && k === placed - 1 && !reduce && step <= ITEMS.length;
          return (
            <span key={i} className={`login-demo-day${outside ? " is-outside" : ""}${!outside && day === today ? " is-today" : ""}`}>
              <b>{day}</b>
              {on && (
                <span className={`ev-pill${isNew ? " is-new" : ""}`} style={courseVar(ITEMS[k].color)}>
                  <span className="ev-text">{ITEMS[k].title}</span>
                </span>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default LoginDemo;
