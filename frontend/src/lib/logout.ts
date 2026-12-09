import { useState } from "react";
import { clearCache } from "./cache";
import { clearDrafts } from "./chatDrafts";
import { clearFilters } from "./filters";
import { clearParseJob } from "./parseJob";
import { rememberNotificationsFor, turnOffNotifications, turnOffNotificationsAfterLogout } from "./notifications";
import { supabase } from "./supabase";

// The logout in progress. A second tap joins it instead of starting another: by then the first has turned this
// device's notifications off, so a second run would remember them as off and logging back in here wouldn't
// turn them on again (#70).
let running: Promise<void> | null = null;

// Log out of this browser. First stop this device getting the account's notifications, while we're still
// logged in to do it, so the next person to use it doesn't see them. Gives up on that after 3 seconds.
export function logOut(): Promise<void> {
  running ??= run().finally(() => {
    running = null;
  });
  return running;
}

async function run(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  // Before they're turned off below, so logging back in on this device can turn them on again
  rememberNotificationsFor(data.session?.user.id);
  const giveUp = new Promise<void>((resolve) => setTimeout(resolve, 3000));
  await Promise.race([turnOffNotifications().catch(console.error), giveUp]);
  // "local" logs out this browser even if the network request fails. App.tsx then calls afterLogout.
  await supabase.auth.signOut({ scope: "local" });
}

// Whenever nobody is logged in on this browser, however that happened (#66): the Log out button, a session that
// ran out or was revoked, an account deleted on another device, another tab logging out, or any of those while
// Cohort was closed. App.tsx calls it from Supabase's auth events with the account that was logged in, if it knew.
// It can't call Supabase: the login is already gone, and calling it from inside an auth event would hang.
export function afterLogout(userId: string | undefined): void {
  turnOffNotificationsAfterLogout(userId).catch(console.error);
  // A syllabus read for this account shouldn't pop up for whoever logs in next
  clearParseJob();
  // Nor should the calendar filters, which name this person's courses
  clearFilters();
  // Or anything the tabs kept from this account's last visit (lib/cache.ts)
  clearCache();
  // And nothing half-typed in a chat
  clearDrafts();
}

// For a Log out button: whether this button's logout is still running (up to 3 seconds while notifications
// are turned off), so it can say so and not look broken.
export function useLogOut(): { loggingOut: boolean; logOut: () => void } {
  const [loggingOut, setLoggingOut] = useState(false);
  return {
    loggingOut,
    logOut: () => {
      setLoggingOut(true);
      logOut()
        .catch(console.error)
        .finally(() => setLoggingOut(false));
    },
  };
}
