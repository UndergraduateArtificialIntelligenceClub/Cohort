import { useSyncExternalStore } from "react";

// Installing Cohort as a home screen app, from the manifest (public/manifest.webmanifest).
// The service worker (public/sw.js) only handles notifications, so nothing is cached for offline use.
// On phones the login page offers it (components/InstallCard.tsx), before signing in: an iPhone's Home Screen
// app doesn't share the browser's login, so installing first means signing in once instead of twice.
// - Android (Chrome, Edge, Samsung Internet): the card's button opens the browser's own install dialog.
// - iPhone and iPad have no install dialog, so the card opens the steps (components/InstallSteps.tsx), which
//   differ by browser. They also open from Notifications on the Manage account page, since notifications need
//   the Home Screen app there.
// - Computers: nothing from us. Chrome and Edge show their own install button in the address bar.

// Opened from the home screen icon rather than a browser tab
export function isInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

// ---------- Which steps to show ----------

// iPads say they're Macs, but Macs don't have touch screens
export function isAppleMobile(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export type InstallGuide =
  | "iphone-safari" // Share is in the bar at the bottom
  | "iphone-safari-new" // Safari 26 and later: Share is inside the page menu (three lines), then View More
  | "iphone-chrome" // Share is at the top right, in the address bar
  | "iphone-other" // Firefox, Edge and the rest: easiest is to switch to Safari
  | "in-app" // opened inside Instagram, Discord, Snapchat...: those browsers can't add to the Home Screen at all
  | "android"
  | "other";

// Worked out from the browser's name for itself. Only decides which wording to show, so a wrong guess still
// leaves the person with steps that mention the right buttons.
export function installGuide(ua: string = navigator.userAgent): InstallGuide {
  // Apps that open links in their own little browser. Most students arrive from one of these.
  if (/Instagram|FBAN|FBAV|FB_IAB|Snapchat|TikTok|musical_ly|Line\/|LinkedInApp|Discord/i.test(ua)) return "in-app";
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    if (/CriOS/.test(ua)) return "iphone-chrome";
    if (/FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(ua)) return "iphone-other";
    // Safari says its own version as "Version/26.1". Each guide also says what to do if the button it names
    // isn't there, in case this guess is off.
    const version = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
    return version >= 26 ? "iphone-safari-new" : "iphone-safari";
  }
  if (/Android/.test(ua)) return "android";
  return "other";
}

// ---------- The browser's own install dialog (Android, and Chrome and Edge on computers) ----------

// Not in TypeScript's DOM types yet
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

// The browser can fire this before React renders, so listen as soon as this file loads. The event isn't
// cancelled: the browser's own install hints (the address bar button on computers) keep working as before.
let installEvent: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

window.addEventListener("beforeinstallprompt", (event) => {
  installEvent = event as BeforeInstallPromptEvent;
  notify();
});
window.addEventListener("appinstalled", () => {
  installEvent = null;
  notify();
});

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Opens the browser's install dialog, once the browser says Cohort can be installed. null until then, and
// always null on iPhone, which has no such dialog.
export function useInstallDialog(): (() => void) | null {
  const event = useSyncExternalStore(subscribe, () => installEvent);
  if (!event) return null;
  return () => {
    // The browser only lets each event open the dialog once
    installEvent = null;
    notify();
    event.prompt().catch(console.error);
  };
}
