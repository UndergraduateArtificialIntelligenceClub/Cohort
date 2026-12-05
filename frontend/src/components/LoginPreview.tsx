import { useEffect, useRef, useState, type CSSProperties } from "react";
import { chipColors, PALETTE } from "../lib/courseColors";
import { monthOf, monthTitle, monthWeeks } from "../lib/dateText";
import { todayISO, WEEK_START } from "../lib/planner";

// The sign-in page's picture of what Cohort does: a course's folder of syllabus files is dragged onto a month
// calendar, the calendar lights up to take it, and when it's let go that course's deadlines pop into their days.
// Then the next course's folder, in the next course color, until the month is full, and it starts over. Decoration only: hidden from
// screen readers and not clickable. With reduced motion it shows the finished month.

type Item = { title: string; day: number };
type Syllabus = { course: string; colorAt: number; items: Item[] };

// Five courses in the order new courses get their colors (blue, purple, orange, yellow, green: NEW_COURSE_ORDER in
// lib/courseColors.ts), each with three deadlines on days no other course uses
const SYLLABI: Syllabus[] = [
  { course: "CMPUT 174", colorAt: 0, items: [{ title: "Assignment 3", day: 4 }, { title: "Quiz 4", day: 11 }, { title: "Final exam", day: 18 }] },
  { course: "MATH 125", colorAt: 4, items: [{ title: "Problem set 6", day: 9 }, { title: "Midterm 2", day: 15 }, { title: "Final exam", day: 22 }] },
  { course: "BIOL 107", colorAt: 1, items: [{ title: "Lab report", day: 2 }, { title: "Essay", day: 14 }, { title: "Final exam", day: 23 }] },
  { course: "ECON 101", colorAt: 3, items: [{ title: "Problem set 4", day: 7 }, { title: "Quiz 3", day: 16 }, { title: "Final exam", day: 21 }] },
  { course: "PSYCO 104", colorAt: 2, items: [{ title: "Reading quiz", day: 3 }, { title: "Term paper", day: 10 }, { title: "Final exam", day: 17 }] },
];

// Timing of the loop, in ms
const SHOW = 350; // the folder appears before the cursor heads for it
const REACH = 550; // the cursor glides to the folder
const HOVER = 200; // it rests on the folder a moment before pressing
const PRESS = 160; // it presses down (the arrow becomes a closed hand) and the folder lifts
const DRAG = 900;
const DROP = 240; // it lets go and the folder sinks in
const NEXT_FILE = 900; // while the deadlines pop in, before the next folder
const HOLD = 2200; // the full month stays up this long
const CLEAR = 450; // the month empties out before it starts over
const EASE = "cubic-bezier(0.45, 0, 0.2, 1)";

// Where the cursor's tip holds the folder, from the folder's top-left: on the front panel, right of centre
const GRIP = { x: 48, y: 44 };

const colorVars = (colorAt: number) => {
  const hex = PALETTE[colorAt].hex;
  const chip = chipColors(hex);
  return { "--c": hex, "--c-fill": chip?.fill, "--c-text": chip?.text } as CSSProperties;
};

// The pointer's two shapes, drawn in the style of the macOS ones: the arrow, and the closed hand while it drags.
// Each is placed so its hotspot (the arrow's tip, the middle of the fist) sits on the cursor's position.
type CursorShape = "arrow" | "grab";

function Cursor({ shape }: { shape: CursorShape }) {
  return (
    <>
      <svg className={`login-cursor-arrow${shape === "arrow" ? " is-on" : ""}`} viewBox="0 0 16 20" width="16" height="20">
        <path d="M1 1v15l4-3.6 2.7 6 2.6-1.1-2.6-5.8H13L1 1z" />
      </svg>
      <svg className={`login-cursor-hand is-grab${shape === "grab" ? " is-on" : ""}`} viewBox="0 0 22 22" width="22" height="22">
        <path d="M4.5 11V9.2a1.6 1.6 0 0 1 3.2 0v-.6a1.6 1.6 0 0 1 3.2 0v0a1.6 1.6 0 0 1 3.2 0v.6a1.6 1.6 0 0 1 3.2 0V14c0 3.3-2.5 6-6 6h-1.8c-2.3 0-3.6-1-4.7-2.6L3 13.4a1.5 1.5 0 0 1 1.5-2.4z" />
        <path className="crease" d="M7.7 9.2v2.2M10.9 8.6v2.4M14.1 8.6v2.4" />
      </svg>
    </>
  );
}

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function LoginPreview() {
  const today = todayISO();
  const month = monthOf(today);
  const dateOf = (day: number) => `${month.slice(0, 8)}${String(day).padStart(2, "0")}`;

  const still = reduceMotion();
  // The syllabus being dragged in (null between files), whether it's over the calendar, and how many syllabi
  // have been dropped so far
  // (with reduced motion, the last file just sits above the finished month, so the upload still shows)
  const [file, setFile] = useState<number | null>(still ? SYLLABI.length - 1 : 0);
  const [over, setOver] = useState(false);
  const [dropped, setDropped] = useState(still ? SYLLABI.length : 0);
  const [clearing, setClearing] = useState(false);
  const [shape, setShape] = useState<CursorShape>("arrow");

  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const token = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (reduceMotion()) return;
    const timers: number[] = [];
    const at = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms));
    // Where the cursor is now, from the preview's top-left, so each move starts where the last one ended
    let spot = { x: 0, y: 0 };

    const local = (rect: DOMRect) => {
      const box = root.current!.getBoundingClientRect();
      return { x: rect.left - box.left, y: rect.top - box.top };
    };

    // via: a point to pass through on the way (and how far along), so the cursor can follow the folder's curve
    type Point = { x: number; y: number };
    function moveCursor(to: Point, duration: number, fade?: "in" | "out", via?: Point & { offset: number }) {
      const el = cursor.current;
      if (!el) return;
      el.animate(
        [
          { transform: `translate(${spot.x}px, ${spot.y}px)`, ...(fade === "in" && { opacity: 0 }), ...(fade === "out" && { opacity: 1 }) },
          ...(via ? [{ transform: `translate(${via.x}px, ${via.y}px)`, offset: via.offset }] : []),
          { transform: `translate(${to.x}px, ${to.y}px)`, opacity: fade === "out" ? 0 : 1 },
        ],
        { duration, easing: EASE, fill: "forwards" },
      );
      spot = to;
    }

    // A click: the cursor dips while the button is held, and comes back when it's let go
    function press(down: boolean) {
      // On the inner wrapper: a scale on the moving box itself would also scale its position and slide it off
      cursor.current?.firstElementChild?.animate([{ scale: down ? 1 : 0.88 }, { scale: down ? 0.88 : 1 }], {
        duration: 120,
        easing: "ease-out",
        fill: "forwards",
      });
    }

    // The cursor comes in from below the folder (fading in the first time) and settles on its front
    function reach(first: boolean) {
      const el = token.current;
      if (!el || !root.current) return;
      const folder = local(el.getBoundingClientRect());
      const grip = { x: folder.x + GRIP.x, y: folder.y + GRIP.y };
      if (first) spot = { x: grip.x + 40, y: grip.y + 90 };
      moveCursor(grip, REACH, first ? "in" : undefined);
    }

    // Pressed: the folder lifts off the desktop
    function grab() {
      setShape("grab");
      press(true);
      token.current?.animate([{ transform: "scale(1)" }, { transform: "scale(1.06)" }], {
        duration: PRESS,
        easing: "ease-out",
        fill: "forwards",
      });
    }

    // Folder and cursor travel together to the middle of the calendar
    function drag() {
      const el = token.current;
      const target = grid.current?.getBoundingClientRect();
      if (!el || !target) return;
      const from = el.getBoundingClientRect();
      const dx = target.left + target.width / 2 - (from.left + from.width / 2);
      const dy = target.top + target.height * 0.45 - (from.top + from.height / 2);
      el.animate(
        [
          { transform: "translate(0, 0) scale(1.06)" },
          { transform: `translate(${dx * 0.35}px, ${dy * 0.25}px) rotate(-5deg) scale(1.06)`, offset: 0.3 },
          { transform: `translate(${dx}px, ${dy}px) rotate(-2deg) scale(1.06)` },
        ],
        { duration: DRAG, easing: EASE, fill: "forwards" },
      );
      // The hand takes the same curved path as the folder, so it never slips off its grip
      moveCursor({ x: spot.x + dx, y: spot.y + dy }, DRAG, undefined, {
        x: spot.x + dx * 0.35,
        y: spot.y + dy * 0.25,
        offset: 0.3,
      });
    }

    // Let go: the folder sinks into the calendar and the cursor stays where it dropped it
    function drop() {
      setShape("arrow");
      press(false);
      const el = token.current;
      if (!el) return;
      const held = getComputedStyle(el).transform;
      el.animate(
        [
          { transform: held, opacity: 1 },
          { transform: `${held} scale(0.4)`, opacity: 0 },
        ],
        { duration: DROP, easing: "ease-in", fill: "forwards" },
      );
    }

    function run(start: number) {
      let t = start;
      SYLLABI.forEach((_, f) => {
        at(t, () => setFile(f));
        t += SHOW;
        at(t, () => reach(f === 0));
        t += REACH + HOVER;
        at(t, grab);
        t += PRESS;
        at(t, drag);
        // The folder opens once it's over the calendar
        at(t + DRAG * 0.55, () => setOver(true));
        t += DRAG;
        at(t, drop);
        t += DROP;
        at(t, () => {
          setOver(false);
          setFile(null);
          setDropped(f + 1);
        });
        t += NEXT_FILE;
      });
      t += HOLD;
      at(t, () => {
        setClearing(true);
        moveCursor({ x: spot.x + 30, y: spot.y + 30 }, CLEAR, "out");
      });
      t += CLEAR;
      at(t, () => {
        setClearing(false);
        setDropped(0);
      });
      at(t, () => run(250));
    }
    run(500);

    return () => timers.forEach(clearTimeout);
  }, []);

  // The chips in each day, from syllabi already dropped; k staggers the three that arrive together
  const chipsOn = (date: string) =>
    SYLLABI.slice(0, dropped).flatMap((s, f) =>
      s.items
        .map((item, k) => ({ ...item, k, id: `${f}-${k}`, colorAt: s.colorAt }))
        .filter((x) => dateOf(x.day) === date),
    );

  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.UTC(2023, 0, 1 + ((WEEK_START + i) % 7))).toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "narrow" }),
  );
  const syllabus = file === null ? null : SYLLABI[file];

  return (
    <div ref={root} className="login-preview" aria-hidden="true" inert>
      {/* Where the next course's folder shows up, as if dragged in from the desktop */}
      <div className="login-lane">
        {syllabus && (
          <div key={file} ref={token} className={`login-folder${over ? " is-over" : ""}`}>
            {/* A blue folder with two files fanned out of it, a blue doc behind a red PDF */}
            <span className="login-folder-back" />
            <span className="login-page is-doc">
              <i />
              <i />
              <i />
            </span>
            <span className="login-page is-pdf">PDF</span>
            <span className="login-folder-front" />
            <span className="login-folder-name">{syllabus.course}</span>
            {/* With reduced motion, the cursor rests on the folder instead of moving */}
            {still && (
              <span className="login-cursor is-still">
                <Cursor shape="arrow" />
              </span>
            )}
          </div>
        )}
      </div>

      <div className={`login-cal${clearing ? " is-clearing" : ""}`}>
        <p className="login-cal-title">{monthTitle(month)}</p>
        <div ref={grid} className={`login-cal-grid${over ? " is-over" : ""}`}>
          {weekdays.map((name, i) => (
            <span key={i} className="login-cal-weekday">
              {name}
            </span>
          ))}
          {monthWeeks(month)
            .flat()
            .map((date, i) => (
              <div key={date ?? `blank-${i}`} className={`login-cal-day${date === today ? " is-today" : ""}`}>
                {date && (
                  <>
                    <span className="login-cal-num">{Number(date.slice(8))}</span>
                    {chipsOn(date).map((chip) => (
                      <span
                        key={chip.id}
                        className="ev-pill login-chip"
                        style={{ ...colorVars(chip.colorAt), "--k": chip.k } as CSSProperties}
                      >
                        <span className="login-chip-title">{chip.title}</span>
                      </span>
                    ))}
                  </>
                )}
              </div>
            ))}
        </div>
      </div>

      {/* The pointer doing the drag and drop: it reaches the folder, presses, carries it over and lets go */}
      {!still && (
        <div ref={cursor} className="login-cursor">
          <span className="login-cursor-body">
            <Cursor shape={shape} />
          </span>
        </div>
      )}
    </div>
  );
}

export default LoginPreview;
