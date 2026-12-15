import { lazy, type ComponentType } from "react";
import { parseInProgress } from "./parseJob";

// A page's code that couldn't download (offline, or a deploy replaced its file). Its own type so PageLoader can
// tell it from a page that crashed while drawing, which App.tsx's PageErrorBoundary handles instead.
export class PageLoadError extends Error {}

// When this tab last reloaded itself to pick up a new version, so a page that still can't download after that
// shows PageLoader's message instead of reloading over and over
const RELOADED_KEY = "cohort:reloaded-for-update";

// Every deploy replaces the page files, and Cohort stays open for days as a home screen app, so the first tab
// someone opens after a deploy asks for a file that's gone. Vercel answers with index.html, the import fails, and
// they used to get "This page couldn't load. Check your connection" with nothing wrong with their connection.
// Online, a reload gets the new version, so do that once. Not while a syllabus is being read (lib/parseJob.ts):
// a reload would throw away the read and still count it toward the day's limit.
function reloadForNewVersion(): boolean {
  if (!navigator.onLine || parseInProgress()) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED_KEY) ?? 0) < 60_000) return false;
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch {
    return false; // Storage blocked: no way to stop a loop, so show the message instead
  }
  window.location.reload();
  return true;
}

// React's lazy(), with a failed download marked as a PageLoadError (#24)
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound React's lazy() uses
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().catch((error: unknown) => {
      // Keeps showing "Loading…" until the reload takes over
      if (reloadForNewVersion()) return new Promise<never>(() => {});
      throw new PageLoadError("Couldn't download this page", { cause: error });
    }),
  );
}

// React's lazy() for a theme's moving decoration (Storm, Bat Flock, Stardust, First Love, Arcane, Aurora, Moonstone,
// Shirayuki, Obsidian, Sincerely, Nocturne).
// Those sit outside every page, so a failed download used to reach the last-resort error boundary and replace the whole app with
// "Something went wrong", which Try again couldn't fix (React keeps a failed download). That happened to anyone
// trying on or buying one of those themes after a deploy, or on a weak connection. The decoration is only looks,
// so without its code it just isn't drawn, until the next time Cohort opens.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound React's lazy() uses
export function lazyDecoration<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().catch((error: unknown) => {
      console.error(error);
      return { default: (() => null) as unknown as T };
    }),
  );
}
