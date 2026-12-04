import type { ReactNode } from "react";
import { installGuide, type InstallGuide } from "../lib/install";
import { IconPageMenu, IconShare } from "./Icons";
import Sheet from "./Sheet";

// How to add Cohort to the Home Screen by hand, with the exact taps for the browser in use (lib/install.ts
// works out which). Opened from the login page's card on phones (InstallCard.tsx), the notification asks, and
// Notifications on the Manage account page.
// iPhone needs this spelled out: there's no install button there, the Share button moves between browsers and
// iOS versions, and notifications don't work until it's done.

const share = <IconShare size={16} className="inline align-[-3px]" />;
const pageMenu = <IconPageMenu size={16} className="inline align-[-3px]" />;

// Where the first tap is, drawn on a little phone: the bar at the bottom (Safari) or the top right (Chrome)
function PhoneHint({ where }: { where: "bottom" | "top" }) {
  const y = where === "bottom" ? 85 : 15;
  const x = where === "bottom" ? 32 : 50;
  return (
    <svg className="install-hint" viewBox="0 0 64 100" width="64" height="100" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="61" height="97" rx="9" className="install-hint-phone" />
      {/* The browser's bar */}
      <rect x="7" y={where === "bottom" ? 78 : 8} width="50" height="14" rx="7" className="install-hint-bar" />
      {/* The button to tap, with a ring so the eye lands on it */}
      <circle cx={x} cy={y} r="9" className="install-hint-ring" />
      <circle cx={x} cy={y} r="4.5" className="install-hint-dot" />
    </svg>
  );
}

type Guide = { intro?: ReactNode; hint?: "bottom" | "top"; steps: ReactNode[] };

// "View More" is how newer iPhones fold the long list of share actions away
const HOME_SCREEN = (
  <>
    Tap <strong>View More</strong> if you see it, scroll down a little, then tap <strong>Add to Home Screen</strong>
  </>
);
const ADD = (
  <>
    Tap <strong>Add</strong> in the top right
  </>
);
const OPEN = (
  <>
    Open <strong>Cohort</strong> from the new icon and sign in there
  </>
);

const GUIDES: Record<InstallGuide, Guide> = {
  "iphone-safari": {
    hint: "bottom",
    steps: [
      <>
        Tap the Share button {share} in the bar at the bottom. Can't see it? Tap {pageMenu} or <strong>•••</strong>{" "}
        first, then <strong>Share</strong>
      </>,
      HOME_SCREEN,
      ADD,
      OPEN,
    ],
  },
  // Checked by the maintainer on their own iPhone, December 2026
  "iphone-safari-new": {
    steps: [
      <>
        Tap the menu button {pageMenu} beside the address bar: three short lines, the bottom one shorter
      </>,
      <>
        Tap <strong>Share</strong> {share}. No menu button? Tap {share} in the bar at the bottom instead
      </>,
      HOME_SCREEN,
      ADD,
      OPEN,
    ],
  },
  // Checked by the maintainer on their own iPhone, December 2026
  "iphone-chrome": {
    hint: "top",
    steps: [
      <>
        Tap the Share button {share} at the top right, in the address bar
      </>,
      HOME_SCREEN,
      ADD,
      OPEN,
    ],
  },
  "iphone-other": {
    intro: "This is easiest in Safari. Open mycohort.ca there, then:",
    hint: "bottom",
    steps: [
      <>
        Tap the Share button {share} in the bar at the bottom
      </>,
      HOME_SCREEN,
      ADD,
      OPEN,
    ],
  },
  "in-app": {
    intro: "You're inside another app's browser, which can't add apps to your Home Screen.",
    steps: [
      <>
        Tap <strong>•••</strong> or the compass icon, then <strong>Open in Safari</strong> (or{" "}
        <strong>Open in browser</strong>)
      </>,
      <>
        There, tap the Share button {share}, or your browser's menu <strong>⋮</strong>
      </>,
      <>
        Tap <strong>Add to Home Screen</strong>
      </>,
      OPEN,
    ],
  },
  android: {
    steps: [
      <>
        Tap your browser's menu <strong>⋮</strong> at the top right
      </>,
      <>
        Tap <strong>Add to Home screen</strong> (some phones say <strong>Install app</strong>)
      </>,
      <>
        Tap <strong>Install</strong> or <strong>Add</strong>
      </>,
      OPEN,
    ],
  },
  other: {
    steps: [
      <>
        Open your browser's menu: <strong>•••</strong>, <strong>⋮</strong> or the Share button {share}
      </>,
      <>
        Tap <strong>Add to Home Screen</strong> or <strong>Install</strong>. If you don't see it, tap{" "}
        <strong>Share</strong> and scroll down
      </>,
      OPEN,
    ],
  },
};

function InstallSteps({ onClose }: { onClose: () => void }) {
  const guide = GUIDES[installGuide()];
  return (
    <Sheet title="Add Cohort to your Home Screen" onClose={onClose}>
      <p className="muted">
        {guide.intro ?? "It opens like an app, without the browser bars, and it's how reminders reach your phone."}
      </p>
      <div className="install-guide">
        {guide.hint && <PhoneHint where={guide.hint} />}
        <ol className="steps">
          {/* Each step's text sits in one span, so the bold words and icon flow inside the sentence */}
          {guide.steps.map((step, i) => (
            <li key={i}>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </div>
      <button type="button" className="btn btn-primary btn-block btn-lg" onClick={onClose}>
        Got it
      </button>
    </Sheet>
  );
}

export default InstallSteps;
