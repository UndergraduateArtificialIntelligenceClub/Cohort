// Why a request failed, in words a student can act on. No UI here; pages put "what didn't happen" in front.
// Supabase passes on the browser's own words when a request never got through ("TypeError: Failed to fetch", Safari's
// "Load failed", Firefox's "NetworkError") and Postgres's when it was refused; neither means anything to a student,
// so pages log the raw error to the console and show the fix instead.

// "offline": the device says so. "unreachable": the request never got to Supabase. "server": Supabase answered with
// an error.
export type Failure = "offline" | "unreachable" | "server";

export function failure(e: unknown): Failure {
  if (!navigator.onLine) return "offline";
  return /failed to fetch|load failed|networkerror/i.test(e instanceof Error ? e.message : String(e)) ? "unreachable" : "server";
}

// What to do about each
export const FIX: Record<Failure, string> = {
  offline: "You're offline. Try again once you're back.",
  unreachable: "Check your connection and try again.",
  server: "Try again in a moment.",
};

export const fixFor = (e: unknown) => FIX[failure(e)];
