import { useSyncExternalStore } from "react";
import { API } from "./config";
import { logEvent } from "./metrics";
import { authHeaders } from "./supabase";
import type { ParseResponse } from "../types";

// The syllabus being read right now. It lives here, outside the Upload page, so switching to another tab while
// the parser works doesn't lose it: the page used to keep it in its own state, which went away with the page,
// and the result was thrown out when it came back. Coming back to Upload shows the review popup, and the Upload
// tab shows a spinner while it reads and a dot once it's ready (App.tsx).

export type ParseJob =
  | { status: "idle" }
  | { status: "reading" }
  // text is the syllabus text for the review popup's course name check, null when there isn't any
  | { status: "ready"; result: ParseResponse; text: string | null }
  | { status: "failed"; error: string };

let job: ParseJob = { status: "idle" };
// Bumped by clearParseJob, so an answer that arrives after a logout or a cancel is dropped
let run = 0;
// Stops the request being sent right now, so Cancel frees the page at once instead of waiting for an answer
let stop: AbortController | null = null;

// A read that takes this long has hung somewhere, so it's stopped with a message instead of spinning until a reload.
// The backend gives up on Gemini after 90 seconds (GEMINI_TIMEOUT_SECONDS in backend/main.py) and says so; this is
// later, so its message arrives first, and it still ends a request that never got an answer at all.
const READ_TIMEOUT_MS = 120_000;
const TOO_LONG = "Reading your syllabus took too long, so it was stopped. Try again, or paste just the schedule.";
const listeners = new Set<() => void>();

function set(next: ParseJob) {
  job = next;
  listeners.forEach((listener) => listener());
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useParseJob(): ParseJob {
  return useSyncExternalStore(subscribe, () => job);
}

type Finished = Extract<ParseJob, { status: "ready" | "failed" }>;

// Whoever takes the result: the Upload page while it's open, nobody while the student is on another tab
let taker: ((done: Finished) => void) | null = null;

function deliver() {
  if (!taker || (job.status !== "ready" && job.status !== "failed")) return;
  const done = job;
  const handler = taker;
  set({ status: "idle" });
  handler(done);
}

// The Upload page calls this while it's open, to get the result once (and only once) it's ready. A result that
// came in while the page was closed is handed over right after it opens. Returns the function to stop taking.
export function takeParseResult(handler: (done: Finished) => void): () => void {
  taker = handler;
  queueMicrotask(deliver);
  return () => {
    if (taker === handler) taker = null;
  };
}

// Forget the job: when the student presses Cancel, and on logout, so the next person to log in on this browser
// doesn't see it
export function clearParseJob() {
  run++;
  stop?.abort();
  stop = null;
  set({ status: "idle" });
}

// Turns a failed backend response into a readable message. FastAPI sends errors as { "detail": "..." }
async function readError(res: Response) {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {
    // the body wasn't JSON, so fall through to the generic message
  }
  return `Server error (${res.status})`;
}

async function request(file: File | null, text: string, uploadId: string, signal: AbortSignal): Promise<ParseResponse> {
  // The backend only parses for logged in users. The upload id is the same on the resend below, so the backend
  // counts the upload once toward the day's limit.
  const headers = { ...(await authHeaders()), "X-Upload-Id": uploadId };
  let res: Response;
  if (file) {
    const form = new FormData();
    form.append("file", file); // matches the /parse-pdf endpoint (#25)
    res = await fetch(`${API}/parse-pdf`, { method: "POST", headers, body: form, signal });
  } else {
    res = await fetch(`${API}/parse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ text }),
      signal,
    });
  }
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

function whenVisible(): Promise<void> {
  if (document.visibilityState === "visible") return Promise.resolve();
  return new Promise((resolve) => {
    const onChange = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", onChange);
      resolve();
    };
    document.addEventListener("visibilitychange", onChange);
  });
}

// Send a PDF, or pasted text when file is null. Only one runs at a time; the Upload page's button is off meanwhile,
// and Cancel (clearParseJob) ends it.
export async function startParse(file: File | null, text: string): Promise<void> {
  if (job.status === "reading") return;
  const mine = ++run;
  // Not crypto.randomUUID(): that's missing on plain http, like a phone testing the dev server over Wi-Fi
  const uploadId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const controller = new AbortController();
  stop = controller;
  set({ status: "reading" });

  // Each send gets the full time: the second one below starts once the student is back, after the first was cut off
  let timedOut = false;
  async function send() {
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, READ_TIMEOUT_MS);
    try {
      return await request(file, text, uploadId, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  // Phones can cut the connection when the student switches to another app while it reads, so the request
  // fails with a network error that isn't the server's fault. Then it's sent once more, when they're back.
  let leftApp = document.visibilityState === "hidden";
  const onHide = () => {
    if (document.visibilityState === "hidden") leftApp = true;
  };
  document.addEventListener("visibilitychange", onHide);

  try {
    let data: ParseResponse;
    try {
      data = await send();
    } catch (e) {
      if (!(e instanceof TypeError) || !leftApp || mine !== run) throw e;
      await whenVisible();
      if (mine !== run) return;
      data = await send();
    }
    if (mine !== run) return;
    logEvent("parsed", "syllabus", { found: data.deadlines.length, undated: data.undated?.length ?? 0 });
    // An older backend sends no text; fall back to what was pasted for the course name check
    set({ status: "ready", result: data, text: data.text ?? (file ? null : text) });
    deliver();
  } catch (e) {
    if (mine !== run) return;
    logEvent("parse_failed", "syllabus");
    let error = "Something went wrong.";
    if (timedOut) error = TOO_LONG;
    else if (e instanceof TypeError) error = "Couldn't reach the server. Is the backend running?";
    else if (e instanceof Error) error = e.message;
    set({ status: "failed", error });
    deliver();
  } finally {
    document.removeEventListener("visibilitychange", onHide);
    if (stop === controller) stop = null;
  }
}
