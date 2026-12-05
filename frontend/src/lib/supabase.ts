import { createClient } from "@supabase/supabase-js";

// The one Supabase client the whole app uses. Import it from here instead of creating another.
// The URL and public key come from frontend/.env (see the README's env setup step).
// Exported for public/sw.js, which can't use this client (see lib/notifications.ts).
export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? "";
export const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

// False when frontend/.env has no Supabase keys yet. App.tsx shows a setup message instead of the app.
export const supabaseConfigured = supabaseUrl !== "" && supabaseKey !== "";

// createClient crashes on an empty URL, so without keys it gets a placeholder that is never called.
export const supabase = createClient(supabaseUrl || "http://localhost", supabaseKey || "missing-key");

// The logged in user's token for backend requests, so the backend knows who's asking.
// Empty when no one is logged in (e.g. Supabase isn't set up locally).
export async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
