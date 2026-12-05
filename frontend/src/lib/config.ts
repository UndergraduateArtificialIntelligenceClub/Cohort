export const APP_NAME = "Cohort";

export const API = (import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
// Google Calendar import (lib/googleCalendar.ts) is hidden until Google has verified the app for reading
// calendars: until then Google shows a warning and lets at most 100 people connect. Set VITE_GOOGLE_CALENDAR=on
// (locally, or in Vercel once verified) to show it for everyone. Before that, the team can show it in their own
// browser on the live site, to test it and record Google's demo video, by running
// localStorage.setItem("cohort-google-calendar", "on") in the console and reloading. See docs/how-it-works.md,
// "Google Calendar import".
function googleCalendarOn(): boolean {
  if (import.meta.env.VITE_GOOGLE_CALENDAR === "on") return true;
  try {
    return localStorage.getItem("cohort-google-calendar") === "on";
  } catch {
    return false; // storage blocked
  }
}
export const GOOGLE_CALENDAR = googleCalendarOn();
