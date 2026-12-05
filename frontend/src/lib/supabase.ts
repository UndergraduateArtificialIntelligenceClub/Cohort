import { createClient } from "@supabase/supabase-js";

// The one Supabase client the whole app uses. Import it from here instead of creating another.
// The URL and public key come from frontend/.env (see the README's env setup step).
const url = import.meta.env.VITE_SUPABASE_URL ?? "";
const key = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

// False when frontend/.env has no Supabase keys yet. App.tsx shows a setup message instead of the app.
export const supabaseConfigured = url !== "" && key !== "";

// createClient crashes on an empty URL, so without keys it gets a placeholder that is never called.
export const supabase = createClient(url || "http://localhost", key || "missing-key");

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
