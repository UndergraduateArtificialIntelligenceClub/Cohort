import { useEffect, useState, type ReactNode } from "react";
import {
  markAsked,
  loadNotificationSettings,
  saveNotificationSettings,
  turnOffNotifications,
  turnOnNotifications,
  usePushStatus,
  type NotificationSettings as Settings,
} from "../lib/notifications";
import { IconBell, IconCalendar, IconListChecks, IconUsers } from "./Icons";
import InstallSteps from "./InstallSteps";
import { Button, Notice, Sheet, Spinner, Switch } from "./ui";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

// The Notifications popup, opened from the bell in the desktop nav (App.tsx)
function NotificationSettings({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Notifications" onClose={onClose}>
      <NotificationOptions />
    </Sheet>
  );
}

// The kinds you can switch off, each a plain row with an icon. Short on purpose: what's sent and when is in
// supabase/migrations (claim_due_notifications) and the Notifications section of docs/how-it-works.md.
const KINDS: { key: keyof Settings; label: string; meta: string; icon: ReactNode }[] = [
  {
    key: "deadlines",
    label: "Deadline reminders",
    // The evening before (24 hours before when it has a time), the 3-day heads-up and the Sunday summary
    meta: "A day before, 3 days before exams and anything worth 15% or more, and a Sunday recap",
    icon: <IconCalendar size={20} />,
  },
  { key: "due_today", label: "Due today", meta: "A list at 9 AM. Nothing on quiet days", icon: <IconListChecks size={20} /> },
  // The privacy rule: who and which course, never what they wrote
  { key: "study_buddy", label: "Study buddy", meta: "New matches and messages, never what they wrote", icon: <IconUsers size={20} /> },
];

// On/off for this device, then which kinds to send (to all your devices). In the popup above, and inline on the
// Manage account page (pages/Account.tsx), which is where phones find it.
export function NotificationOptions() {
  const status = usePushStatus();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    loadNotificationSettings()
      .then(setSettings)
      .catch((e) => setError(errorText(e, "Couldn't load your notification settings.")));
  }, []);

  async function turnOn() {
    setBusy(true);
    setError("");
    try {
      await turnOnNotifications();
    } catch (e) {
      setError(errorText(e, "Couldn't turn on notifications."));
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setError("");
    try {
      await turnOffNotifications();
      // They chose this, so don't ask again after an upload or a study buddy search
      markAsked("deadlines");
      markAsked("study-buddy");
    } catch (e) {
      setError(errorText(e, "Couldn't turn off notifications."));
    } finally {
      setBusy(false);
    }
  }

  // Shown at once, put back if saving fails
  async function change(key: keyof Settings, value: boolean) {
    if (!settings) return;
    const previous = settings;
    const next = { ...settings, [key]: value };
    setSettings(next);
    setError("");
    try {
      await saveNotificationSettings(next);
    } catch (e) {
      setSettings(previous);
      setError(errorText(e, "Couldn't save that."));
    }
  }

  return (
    <div className="set-rows">
      <DeviceRow status={status} busy={busy} onTurnOn={turnOn} onTurnOff={turnOff} />

      {error && (
        <Notice tone="error" className="my-2">
          {error}
        </Notice>
      )}

      <fieldset className="set-kinds" disabled={!settings}>
        <legend className="sr-only">What to send</legend>
        {KINDS.map((kind) => (
          <label key={kind.key} className="set-row">
            {kind.icon}
            <span className="set-text">
              <span className="set-label">{kind.label}</span>
              <span className="set-meta">{kind.meta}</span>
            </span>
            <Switch checked={settings?.[kind.key] ?? true} onChange={(on) => change(kind.key, on)} />
          </label>
        ))}
      </fieldset>
      <p className="set-foot">On all your devices. Nothing is sent between 11 PM and 8 AM.</p>
    </div>
  );
}

type DeviceRowProps = {
  status: ReturnType<typeof usePushStatus>;
  busy: boolean;
  onTurnOn: () => void;
  onTurnOff: () => void;
};

// The first row: whether this device gets notifications. A switch when it can; otherwise why not, in its place.
function DeviceRow({ status, busy, onTurnOn, onTurnOff }: DeviceRowProps) {
  const canSwitch = status === "on" || status === "off" || status === "loading";
  const reason: ReactNode = {
    loading: null,
    on: null,
    off: null,
    "not-set-up": "Not set up on this copy of Cohort. Add VITE_VAPID_PUBLIC_KEY to frontend/.env (see the README).",
    unsupported: "This browser can't show notifications from Cohort. Chrome, Edge, Firefox and Safari can.",
    blocked:
      "Blocked for Cohort. Allow them in your browser's site settings (on iPhone: Settings → Notifications → Cohort), then come back here.",
    "install-first": "On iPhone and iPad, add Cohort to your Home Screen and open it from there first.",
  }[status];

  if (!canSwitch) {
    return (
      <div className="set-row">
        <IconBell size={20} />
        <span className="set-text">
          <span className="set-label">This device</span>
          <span className="set-meta">{reason}</span>
        </span>
        {status === "install-first" && <InstallHelp />}
      </div>
    );
  }
  return (
    <label className="set-row">
      <IconBell size={20} />
      <span className="set-text">
        <span className="set-label">This device</span>
      </span>
      {busy && (
        <span className="contents text-ink-3">
          <Spinner />
        </span>
      )}
      <Switch
        label="Notifications on this device"
        checked={status === "on"}
        disabled={busy || status === "loading"}
        onChange={(on) => (on ? onTurnOn() : onTurnOff())}
      />
    </label>
  );
}

// iPhone and iPad in the browser: notifications only work from the Home Screen app. The login page offers the
// steps on phones; this is where to find them after that.
function InstallHelp() {
  const [showSteps, setShowSteps] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setShowSteps(true)}>
        Show me how
      </Button>
      {showSteps && <InstallSteps onClose={() => setShowSteps(false)} />}
    </>
  );
}

export default NotificationSettings;
