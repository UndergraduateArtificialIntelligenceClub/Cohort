import { createClient, isAuthRetryableFetchError, type AuthError, type User } from "@supabase/supabase-js";

// The one Supabase client the whole app uses. Import it from here instead of creating another.
// The URL and public key come from frontend/.env (see the README's env setup step).
// Exported for public/sw.js, which can't use this client (see lib/notifications.ts).
export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? "";
export const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

// False when frontend/.env has no Supabase keys yet. App.tsx shows a setup message instead of the app.
export const supabaseConfigured = supabaseUrl !== "" && supabaseKey !== "";

// createClient crashes on an empty URL, so without keys it gets a placeholder that is never called.
export const supabase = createClient(supabaseUrl || "http://localhost", supabaseKey || "missing-key");

// Where Google, the email confirmation link and the password reset link send someone back to (#67): the page they
// were on, so a link they opened logged out (a study buddy invite, a chat from a push) still opens once they're in.
// The hash is left off because Supabase puts the login tokens there. Supabase accepts any page on the Site URL's
// address; any other address (localhost, a preview) needs a `/**` entry in its Redirect URLs, or it goes to the Site URL.
export function returnUrl(): string {
  return window.location.origin + window.location.pathname + window.location.search;
}

// The logged in user's token for backend requests, so the backend knows who's asking.
// Empty when no one is logged in (e.g. Supabase isn't set up locally).
export async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// True when a sign-up was for an email that already has a confirmed account. Supabase doesn't return an error for
// that: it answers as if it worked, sends no email, and the only sign is a made-up user with no identities. Without
// this check the page said "Check your email" and nothing ever arrived. (An account that was never confirmed isn't
// caught here: Supabase sends that one a new confirmation email, so "Check your email" is right.)
export function alreadyRegistered(user: User | null): boolean {
  return user?.identities?.length === 0;
}

export const NETWORK_ERROR = "Couldn't reach the server. Check your connection and try again.";

// What to show for a failed login, sign-up, reset email or password change. When the request never got an answer, Supabase
// returns an error whose message is the browser's own ("Failed to fetch" in Chrome, "Load failed" in Safari),
// so say what happened instead (#70). A wrong password came through as Supabase's "Invalid login credentials", and
// someone who signed up with Google and then typed a password got the same line with no hint why.
export function authErrorText(error: AuthError): string {
  if (isAuthRetryableFetchError(error)) return NETWORK_ERROR;
  switch (error.code) {
    case "invalid_credentials":
      return "That email and password don't match. If you signed up with Google, use Continue with Google, or reset your password with Forgot password.";
    case "over_request_rate_limit":
      return "Too many tries for now. Wait a few minutes and try again.";
    // Too many emails to this address, or Cohort's sending limit for everyone, which can run out on a busy day
    case "over_email_send_rate_limit":
      return "Too many emails have gone out for now. Wait a while and try again, or use Continue with Google.";
    default:
      return error.message;
  }
}
