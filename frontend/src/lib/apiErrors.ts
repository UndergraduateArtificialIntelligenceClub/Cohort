// What a student sees when a request to our backend fails (#40). It used to say "Couldn't reach the server. Is
// the backend running?" for every failure, which only makes sense to a developer, and it showed for server
// crashes too: a crash used to come back without CORS headers, which the browser reports as a network failure.

const OFFLINE = "You're offline. Connect to the internet and try again.";
// Online but nothing came back: a weak connection, or the server is restarting or down
const UNREACHABLE = "Couldn't connect to Cohort. Check your connection and try again in a minute.";
const SERVER_ERROR = "Something went wrong on our end. Try again in a minute.";
const OTHER = "Something went wrong. Try again.";

// A failed response as a readable message. The backend sends errors as { "detail": "..." }, written for students
export async function responseError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {
    // not JSON, for example a hosting error page
  }
  return res.status >= 500 ? SERVER_ERROR : OTHER;
}

// A caught error as a readable message. fetch throws a TypeError ("Failed to fetch") when no answer came back.
export function failureMessage(e: unknown): string {
  if (e instanceof TypeError) return navigator.onLine ? UNREACHABLE : OFFLINE;
  if (e instanceof Error) return e.message;
  return OTHER;
}
