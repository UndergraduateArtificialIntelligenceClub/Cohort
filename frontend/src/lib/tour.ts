import { useSyncExternalStore } from "react";

// The guided tour: after the welcome card (components/Welcome.tsx), one short run through the app that goes to each
// page itself and lights up the one thing on it that matters (components/Tour.tsx): the calendar, where to upload,
// the course library, finding a study buddy, and the shop. One card per stop, so it takes about 20 seconds; the
// starter quests (lib/coins.ts) then teach the rest by doing it. "Replay the tour" in the account menu runs it again.
//
// Seeing it is remembered with the welcome card (user_metadata.welcomed_at, lib/welcome.ts): ending it any way
// (the last card, Skip, Escape) counts.

// to: the page the step is on. target: a CSS selector for what it lights up, a [data-tour] marker so a redesign is
// less likely to drop it; the first match on screen is used, so a step can name the phone's and the computer's
// version. A step whose target still isn't there once the page has loaded (the library before anyone shared a
// syllabus) is skipped. askName: email signups have no name, so this is where they're asked for one, as an optional
// field on the card, instead of on the signup form.
// fallback: what to light up instead when the target isn't there (a phone left on the Plan view has no calendar
// showing, so its List / Month switch).
export type TourStep = { to: string; target: string; fallback?: string; title: string; body: string; askName?: boolean };

export const TOUR: TourStep[] = [
  {
    to: "/",
    target: '[data-tour="calendar"]',
    fallback: '[data-tour="calendar-views"]',
    title: "This is your calendar",
    body: "Every deadline and exam from your courses lands here, with a reminder the day before.",
  },
  {
    to: "/upload",
    target: '[data-tour="upload-file"]',
    title: "Upload your syllabus here",
    body: "Drop in your course outline and Cohort finds every due date and exam. You check them before anything is saved.",
  },
  {
    to: "/upload",
    target: '[data-tour="upload-library"]',
    title: "Or take it from the library",
    body: "If a classmate already added your course, use theirs instead. Make sure the prof's name matches yours, since sections can have different dates.",
  },
  {
    to: "/classmates",
    target: '[data-tour="classmates-find"]',
    title: "Find people in your classes",
    body: "Once you've added a course, you can find someone in it to study with here. Classmates only see your first name.",
    askName: true,
  },
  {
    to: "/shop",
    target: '[data-tour="shop-items"]',
    title: "Earn coins, spend them here",
    body: "Finish deadlines on time to earn coins, then spend them on themes, frames and fonts.",
  },
];

// ---------- Which step is showing ----------
// replay: started from the account menu, so the last card says Done instead of "Add my first course".

export type TourState = { step: number; replay: boolean } | null;

let state: TourState = null;
const listeners = new Set<() => void>();

function changed(next: TourState) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTour(): TourState {
  return useSyncExternalStore(subscribe, () => state);
}

export function startTour(replay = false) {
  changed({ step: 0, replay });
}

export function goToStep(step: number) {
  if (state) changed({ ...state, step });
}

// The caller remembers it was seen (markWelcomed), since it has the user
export function stopTour() {
  changed(null);
}
