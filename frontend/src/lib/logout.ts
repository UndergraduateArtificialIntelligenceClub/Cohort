import { clearFilters } from "./filters";
import { clearParseJob } from "./parseJob";
import { rememberNotificationsFor, turnOffNotifications } from "./notifications";
import { supabase } from "./supabase";

// Log out of this browser. First stop this device getting the account's notifications, while we're still
// logged in to do it, so the next person to use it doesn't see them. Gives up on that after 3 seconds.
export async function logOut(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  // Before they're turned off below, so logging back in on this device can turn them on again
  rememberNotificationsFor(data.session?.user.id);
  const giveUp = new Promise<void>((resolve) => setTimeout(resolve, 3000));
  await Promise.race([turnOffNotifications().catch(console.error), giveUp]);
  // "local" logs out this browser even if the network request fails
  await supabase.auth.signOut({ scope: "local" });
  // A syllabus read for this account shouldn't pop up for whoever logs in next
  clearParseJob();
  // Nor should the calendar filters, which name this person's courses
  clearFilters();
}
