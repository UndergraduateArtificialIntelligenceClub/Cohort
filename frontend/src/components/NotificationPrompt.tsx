import { useEffect, useState } from "react";
import { type AskPlace, markAsked, turnOnNotifications, usePushStatus } from "../lib/notifications";
import { IconBell } from "./Icons";
import InstallSteps from "./InstallSteps";

type Props = {
  // Which of the two asks this is (see "Asking to turn them on" in lib/notifications.ts)
  place: AskPlace;
  title: string;
  text: string;
  // "Not now", or they turned them on
  onClose: () => void;
};

// The card that asks to turn on notifications. Whoever shows it decides when, and checks wasAsked first; the card
// marks the ask as used only once it's actually on screen. Shows nothing when notifications are already on,
// blocked or can't work here, and then the ask is saved for later. The browser's own question only appears
// after "Turn on".
// iPhone and iPad in the browser: notifications only work from the Home Screen app, so the card says that
// instead and "Show me how" opens the steps.
function NotificationPrompt({ place, title, text, onClose }: Props) {
  const status = usePushStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showSteps, setShowSteps] = useState(false);
  const shown = status === "off" || status === "install-first";

  useEffect(() => {
    if (shown) markAsked(place);
  }, [shown, place]);

  if (!shown) return null;
  const installFirst = status === "install-first";

  async function turnOn() {
    setBusy(true);
    setError("");
    try {
      // Turns into "on" or "blocked". Either way they've answered, so the card goes.
      await turnOnNotifications();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't turn on notifications.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="notice notice-info mb-4" role="region" aria-label="Notifications">
      <IconBell className="text-accent" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        <p className="muted text-sm">
          {installFirst ? "On iPhone and iPad, add Cohort to your Home Screen first, then turn them on there." : text}
        </p>
        {error && <p className="error-text mt-1">{error}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          {installFirst ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowSteps(true)}>
              Show me how
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={turnOn}>
              {busy && <span className="spinner" />}
              Turn on
            </button>
          )}
          <button type="button" className="btn btn-quiet btn-sm" onClick={onClose}>
            Not now
          </button>
        </div>
      </div>
      {showSteps && <InstallSteps onClose={() => setShowSteps(false)} />}
    </div>
  );
}

export default NotificationPrompt;
