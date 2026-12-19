import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { IconArrowRight, IconBell, IconCalendar, IconCheck, IconShare, IconUsers, Logo } from "../components/Icons";
import { APP_NAME } from "../lib/config";
import { courseFromSlug, loadPublicCourse, shareCourse, wantCourse, type PublicCourse } from "../lib/courseLink";
import { loadMyCourses } from "../lib/deadlines";
import { todayISO, whenLabel } from "../lib/planner";
import { supabaseConfigured } from "../lib/supabase";
import type { Deadline } from "../types";
import "./lockin.css";

// What a course link opens (mycohort.ca/c/cmput-174, lib/courseLink.ts): every deadline the course library has for
// that course, and one button to put them all on your calendar. It's the one page of the app that works logged
// out, because it's the page that gets posted where a whole class reads it, and a login page is worth nothing to
// them. Logged out, the button leads to signing up (onJoin), and the course is kept for when they're in; logged
// in, it opens the course's review on the Upload page, the same as "Use" in the library.
// Never says who shared the syllabus: the database doesn't send it.

type Props = { signedIn: boolean; onJoin?: () => void };

const KIND: Record<string, string> = {
  assignment: "Assignment",
  lab: "Lab",
  quiz: "Quiz",
  midterm: "Midterm",
  final: "Final",
  other: "Other",
};

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const monthOf = (iso: string) => utc(iso).toLocaleDateString("en-CA", { timeZone: "UTC", month: "long", year: "numeric" });
const weekdayOf = (iso: string) => utc(iso).toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "short" });

function Course({ signedIn, onJoin }: Props) {
  const { course: slug = "" } = useParams();
  const course = courseFromSlug(slug);
  const navigate = useNavigate();
  // undefined: loading. null: the library doesn't have it.
  const [found, setFound] = useState<{ course: string; entry: PublicCourse | null } | undefined>();
  const [error, setError] = useState("");
  const [mine, setMine] = useState(false);
  const [note, setNote] = useState("");
  const entry = found?.course === course ? found.entry : undefined;
  const today = todayISO();

  useEffect(() => {
    let stale = false;
    loadPublicCourse(course)
      .then((loaded) => !stale && setFound({ course, entry: loaded }))
      .catch((e: Error) => !stale && setError(e.message));
    // Already on my calendar? If this fails the button just says Add, and saving skips what I have
    if (signedIn && supabaseConfigured) {
      loadMyCourses()
        .then((courses) => !stale && setMine(courses.has(course)))
        .catch(() => {});
    }
    return () => {
      stale = true;
    };
  }, [course, signedIn]);

  useEffect(() => {
    document.title = `${course} deadlines · ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [course]);

  // Logged out: remember the course and go sign up. Logged in: the Upload page opens its review.
  function add() {
    wantCourse(course);
    if (signedIn) navigate("/upload");
    else onJoin?.();
  }

  async function share() {
    setNote("");
    try {
      if ((await shareCourse(course)) === "copied") setNote("Link copied. Paste it in your class group chat.");
    } catch (e) {
      setNote((e as Error).message);
    }
  }

  const count = entry?.deadlines.length ?? 0;
  const left = entry?.deadlines.filter((d) => d.date >= today).length ?? 0;
  const months = entry ? byMonth(entry.deadlines) : [];

  return (
    <>
      {!signedIn && (
        <header className="nav-wrap">
          <nav className="nav">
            <Link to="/" className="brand" onClick={onJoin}>
              <Logo />
              <span className="brand-name">{APP_NAME}</span>
            </Link>
            <div className="nav-right">
              <button type="button" className="btn btn-sm" onClick={onJoin}>
                Sign in
              </button>
            </div>
          </nav>
        </header>
      )}
      <main className="page course-page">
        <section className="course-hero">
          <span className="eyebrow">University of Alberta · course deadlines</span>
          <h1 className="course-title">{course}</h1>
          {entry === undefined && !error && <div className="skel" style={{ height: 120 }} role="status" aria-label="Loading" />}
          {error && <p className="error-text">{error}</p>}

          {entry && (
            <>
              <p className="course-lede">
                {entry.instructor ? `${entry.instructor} · ` : ""}
                <strong>{count}</strong> {count === 1 ? "deadline" : "deadlines"}
                {left < count && `, ${left} still to come`}
                {entry.classmates > 0 && (
                  <>
                    {" "}
                    · used by <strong>{entry.classmates}</strong> {entry.classmates === 1 ? "classmate" : "classmates"}
                  </>
                )}
              </p>
              <div className="course-actions">
                {mine ? (
                  <button type="button" className="btn btn-lg" disabled>
                    <IconCheck size={18} /> On your calendar
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-lg" onClick={add}>
                    {signedIn ? "Add to my calendar" : `Add all ${count} to my calendar`}
                    <IconArrowRight size={18} />
                  </button>
                )}
                <button type="button" className={`btn btn-lg${mine ? " btn-primary" : ""}`} onClick={share}>
                  <IconShare size={18} /> Send to your class
                </button>
              </div>
              {!signedIn && <p className="muted text-sm">Free for U of A students. Sign up with your @ualberta.ca email.</p>}
              {note && (
                <p className="muted text-sm" role="status">
                  {note}
                </p>
              )}
            </>
          )}

          {entry === null && (
            <>
              <p className="course-lede">
                Nobody has added {course} yet. Upload its syllabus and {APP_NAME} reads every deadline off it. Then this
                link works for your whole class.
              </p>
              <div className="course-actions">
                <button type="button" className="btn btn-primary btn-lg" onClick={() => (signedIn ? navigate("/upload") : onJoin?.())}>
                  {signedIn ? "Upload the syllabus" : "Be the first to add it"}
                  <IconArrowRight size={18} />
                </button>
              </div>
            </>
          )}
        </section>

        {entry && (
          <>
            <section aria-label={`${course} deadlines`}>
              {months.map(({ month, items }) => (
                <div key={month} className="course-month">
                  <h2 className="eyebrow">{month}</h2>
                  <ul className="course-list">
                    {items.map((d, i) => (
                      <li key={`${d.date}-${d.title}-${i}`} className={`course-row${d.date < today ? " is-past" : ""}`}>
                        <span className="course-date" aria-hidden="true">
                          <b>{Number(d.date.slice(8))}</b>
                          <small>{weekdayOf(d.date)}</small>
                        </span>
                        <span className="row-text">
                          <span className="row-title">{d.title}</span>
                          <span className="row-meta">
                            <span className="sr-only">{`${weekdayOf(d.date)} ${Number(d.date.slice(8))}, `}</span>
                            {[KIND[d.category] ?? "Other", d.weight ? `${d.weight}%` : "", whenLabel(d)].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <p className="muted mt-4 text-sm">
                {entry.sections > 1
                  ? `${entry.sections} syllabi have been shared for ${course}; this is the one most classmates use. `
                  : ""}
                These dates come from a syllabus a classmate uploaded. You check each one against your own section before
                anything is saved.
              </p>
            </section>

            {!signedIn && (
              <section className="course-why" aria-label={`What ${APP_NAME} does`}>
                <div>
                  <IconCalendar size={20} />
                  <p>
                    <b>One calendar for every course.</b> Upload a syllabus, or use one a classmate already did.
                  </p>
                </div>
                <div>
                  <IconBell size={20} />
                  <p>
                    <b>A reminder before each one,</b> and a warning when your heaviest week is coming.
                  </p>
                </div>
                <div>
                  <IconUsers size={20} />
                  <p>
                    <b>People in {course} to study with.</b> Lock in together and see who else is at it.
                  </p>
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}

function byMonth(deadlines: Deadline[]): { month: string; items: Deadline[] }[] {
  const months: { month: string; items: Deadline[] }[] = [];
  for (const d of deadlines) {
    const month = monthOf(d.date);
    const last = months[months.length - 1];
    if (last?.month === month) last.items.push(d);
    else months.push({ month, items: [d] });
  }
  return months;
}

export default Course;
