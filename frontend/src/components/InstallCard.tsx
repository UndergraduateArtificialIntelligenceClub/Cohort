import { useState } from "react";
import { installGuide, isInstalled, useInstallDialog } from "../lib/install";
import { useIsPhone } from "../lib/useIsPhone";
import { IconPhone } from "./Icons";
import InstallSteps from "./InstallSteps";
import { Button } from "./ui";

// "Get the app", on the login page on phones. Asked before signing in on purpose: an iPhone's Home Screen app
// has its own login, so someone who signs in first and installs later has to sign in again, and most never
// install at all, which on iPhone means no reminders. Shows nothing on computers or inside the installed app.
// Android opens the browser's install dialog when there is one; everything else gets the steps.
function InstallCard() {
  const isPhone = useIsPhone();
  const openDialog = useInstallDialog();
  const [showSteps, setShowSteps] = useState(false);

  if (!isPhone || isInstalled()) return null;
  // A phone-sized window on a computer: there's no Home Screen to add it to
  const guide = installGuide();
  if (guide === "other" && !openDialog) return null;

  return (
    <aside className="install-card max-lg:-mb-4" aria-label="Get the app">
      <IconPhone size={20} className="text-accent-icon" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Get Cohort as an app first</p>
        <p className="muted text-sm">
          Add it to your Home Screen, then sign in there. It's how deadline reminders reach your phone.
        </p>
      </div>
      <Button size="sm" onClick={() => (openDialog ? openDialog() : setShowSteps(true))}>
        {openDialog ? "Install" : "Show me how"}
      </Button>
      {showSteps && <InstallSteps onClose={() => setShowSteps(false)} />}
    </aside>
  );
}

export default InstallCard;
