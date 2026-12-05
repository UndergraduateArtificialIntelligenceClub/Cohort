// Deletes study buddy chat files that were uploaded but never sent (or whose every message is gone). pg_cron calls
// this through kick_chat_file_cleanup() once an hour when there's something to delete; the rules are in
// supabase/migrations/20261208144700_chat_file_cleanup.sql. It has to be a function because stored files can
// only be deleted through the Storage API: deleting the row in SQL leaves the file itself behind.
//
// Deploy:   supabase functions deploy clean-chat-files --no-verify-jwt
//           (the cron job proves itself with NOTIFY_SECRET, the same secret as send-notifications)
// Secrets:  none new. NOTIFY_SECRET is already set for send-notifications, and SUPABASE_URL and
//           SUPABASE_SERVICE_ROLE_KEY are on every project.

import { createClient } from "jsr:@supabase/supabase-js@2";

const env = (key: string) => Deno.env.get(key) ?? "";

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

// Same check as send-notifications: same length first, then every character, so the time taken doesn't hint at
// the secret
function sameSecret(given: string, expected: string): boolean {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (!sameSecret(req.headers.get("x-notify-secret") ?? "", env("NOTIFY_SECRET"))) {
    return new Response("Forbidden", { status: 403 });
  }

  // At most 1,000 per call, oldest first; anything left goes in the next hour's call
  const { data, error } = await db.rpc("unsent_chat_files");
  if (error) {
    console.error("unsent_chat_files failed:", error.message);
    return new Response(error.message, { status: 500 });
  }

  const paths = (data ?? []) as string[];
  let removed = 0;
  // The Storage API takes up to 100 at a time
  for (let i = 0; i < paths.length; i += 100) {
    const { data: gone, error: removeError } = await db.storage.from("chat-files").remove(paths.slice(i, i + 100));
    if (removeError) {
      console.error("Couldn't delete chat files:", removeError.message);
      return new Response(removeError.message, { status: 500 });
    }
    removed += gone?.length ?? 0;
  }

  return Response.json({ removed });
});
