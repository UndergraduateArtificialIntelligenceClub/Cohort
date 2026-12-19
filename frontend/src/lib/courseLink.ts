import type { Deadline } from "../types";
import { APP_NAME } from "./config";
import { normalizeCourse } from "./courses";
import { cleanDeadlines } from "./library";
import { supabase, supabaseConfigured } from "./supabase";

// Course links: mycohort.ca/c/cmput-174 shows what the course library has for one course to anyone, logged in or
// not, with one button to put it all on their calendar. It's the link someone drops in a course Discord: useful to
// the 300 people reading it before they've made an account. pages/Course.tsx draws it; the database side is
// public_course() in supabase/migrations/20270116110000_course_links.sql, which never says who shared the entry.

export type PublicCourse = {
  course: string;
  instructor: string | null;
  // How many classmates use this entry (the library's "used by")
  classmates: number;
  // Entries for this course, when different profs' syllabi were shared: the page shows the most used one
  sections: number;
  deadlines: Deadline[];
};

// "CMPUT 174" as it's written in a link: "cmput-174". A space becomes a dash and a real dash becomes two, so
// every course code makes it there and back unchanged.
export function courseSlug(course: string): string {
  return encodeURIComponent(normalizeCourse(course).toLowerCase().replace(/-/g, "--").replace(/ /g, "-"));
}

export function courseFromSlug(slug: string): string {
  let text = slug;
  try {
    text = decodeURIComponent(slug);
  } catch {
    // A mangled link: use it as it is, and it just won't be found
  }
  return normalizeCourse(
    text
      .split("--")
      .map((part) => part.replace(/-/g, " "))
      .join("-")
  );
}

// Built on this site's own address, so it works on mycohort.ca and on a local copy. utm_source=course lets the
// team's /admin page count signups that came from a course link (lib/metrics.ts).
export function courseUrl(course: string): string {
  return `${window.location.origin}/c/${courseSlug(course)}?utm_source=course`;
}

// What the library has for a course, or null when nobody has shared it (or its dates have all passed)
export async function loadPublicCourse(course: string): Promise<PublicCourse | null> {
  if (!supabaseConfigured) return null;
  const { data, error } = await supabase.rpc("public_course", { p_course: course });
  if (error) throw new Error(`Couldn't load ${course}: ${error.message}`);
  const row = data as { course: string; instructor: string | null; classmates: number; sections: number; deadlines: unknown } | null;
  if (!row) return null;
  const deadlines = cleanDeadlines(row.deadlines, row.course);
  if (deadlines.length === 0) return null;
  return { course: row.course, instructor: row.instructor, classmates: row.classmates, sections: row.sections, deadlines };
}

// Send a course's link to the class. Returns "shared", "copied" or "cancelled".
export async function shareCourse(course: string): Promise<"shared" | "copied" | "cancelled"> {
  const url = courseUrl(course);
  const text = `Every ${course} deadline is already on ${APP_NAME}. Add them all to your calendar in one tap:`;
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: `${course} on ${APP_NAME}`, text, url });
      return "shared";
    } catch (e) {
      // Closing the share sheet isn't an error
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  await navigator.clipboard.writeText(`${text} ${url}`);
  return "copied";
}

// The course someone asked to add from a course link, kept on the device until the Upload page opens its review:
// between pressing the button and getting there, a new account still has to sign up, confirm an email, agree to
// the Terms and take the tour. Two days is plenty for that and short enough that it never surprises anyone later.
const WANTED_KEY = "cohort:course-wanted";
const WANTED_MS = 2 * 86_400_000;

export function wantCourse(course: string) {
  try {
    localStorage.setItem(WANTED_KEY, JSON.stringify({ course, at: Date.now() }));
  } catch {
    // Storage blocked: they'll find the course in the library on the Upload page
  }
}

// The wanted course, once: asking for it forgets it
export function takeWantedCourse(): string | null {
  try {
    const raw = localStorage.getItem(WANTED_KEY);
    if (!raw) return null;
    localStorage.removeItem(WANTED_KEY);
    const { course, at } = JSON.parse(raw) as { course?: unknown; at?: unknown };
    if (typeof course !== "string" || typeof at !== "number" || Date.now() - at > WANTED_MS) return null;
    return normalizeCourse(course) || null;
  } catch {
    return null;
  }
}
