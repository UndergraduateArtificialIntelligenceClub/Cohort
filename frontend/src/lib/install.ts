// Installing Cohort as a home screen app, from the manifest (public/manifest.webmanifest).
// The service worker (public/sw.js) only handles notifications, so nothing is cached for offline use.
// - Chrome and Edge (desktop and Android) offer their own install prompt and address bar button. We used to
//   swap that for an item in the account menu; that item went with the Manage account page, so the browser's
//   own prompt is back.
// - iPhone and iPad have no install prompt, so the steps (components/InstallSteps.tsx) open from the
//   notifications card and from Notifications on the Manage account page, since notifications need it there.

// Opened from the home screen icon rather than a browser tab
export function isInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}
