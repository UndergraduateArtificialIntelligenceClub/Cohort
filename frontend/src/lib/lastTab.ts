// The last tab someone was on (with its ?query), so pages that aren't tabs, like Manage account, can offer
// "Back to Calendar" and return to exactly where they were. Kept in memory: after a reload it's Calendar.
// App.tsx's PageSlot records it on every address change.

export const TAB_LABELS: Record<string, string> = {
  "/": "Calendar",
  "/upload": "Upload",
  "/classmates": "Classmates",
  "/locker": "Locker",
  // Not a tab, but a page people leave for Manage account and come back to
  "/shop": "Shop",
};

let last = "/";

export function rememberTab(pathname: string, search: string) {
  if (pathname in TAB_LABELS) last = pathname + search;
}

export function lastTab(): { to: string; label: string } {
  const pathname = last.split("?")[0];
  return { to: last, label: TAB_LABELS[pathname] ?? "Calendar" };
}
