// Is this tab in the middle of a password reset? The reset email's link logs the person in with "type=recovery"
// in the address, and Supabase removes that from the address bar straight away. So a refresh used to look like
// a normal login and skipped "Set a new password" (bug 68). Remember it for this tab until they save a password,
// back out or log out. sessionStorage, so a new tab or a later visit opens the app as usual.

const KEY = "cohort:resetting-password";

// Read when the app loads, before Supabase clears the address
const openedFromResetLink = new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery";

export function resettingPassword(): boolean {
  if (openedFromResetLink) return true;
  try {
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    // Storage blocked (some private modes)
    return false;
  }
}

export function rememberResetting(resetting: boolean): void {
  try {
    if (resetting) sessionStorage.setItem(KEY, "1");
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage blocked: a refresh skips the screen, as it did before
  }
}
