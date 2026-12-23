// Sends Cohort's push notifications. pg_cron calls this through kick_notifications() whenever something is due
// (see supabase/migrations/20261121120000_notifications.sql); it doesn't run on a timer of its own.
//
// Deploy:   supabase functions deploy send-notifications --no-verify-jwt
//           (no Supabase login is involved: the cron job proves itself with NOTIFY_SECRET instead)
// Secrets:  supabase secrets set NOTIFY_SECRET=... VAPID_KEYS='...' VAPID_CONTACT=mailto:...
//           SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are already there on every project.
// The README's "Notifications" section has the full setup.

import { createClient } from "jsr:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";
import { composeNotification, type DueRow, type PushPayload, type PushTarget } from "./compose.ts";

const env = (key: string) => Deno.env.get(key) ?? "";

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

// VAPID keys prove to the browsers' push services that the pushes come from us.
// VAPID_KEYS is the JSON that supabase/scripts/generate-vapid-keys.mjs prints.
let vapidKeys: Promise<CryptoKeyPair> | null = null;
function loadVapidKeys() {
  vapidKeys ??= webpush.importVapidKeys(JSON.parse(env("VAPID_KEYS")));
  return vapidKeys;
}

// Same length check first, then compare every character, so the time taken doesn't hint at the secret
function sameSecret(given: string, expected: string): boolean {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// The Topic header, from the notification's tag. Apple turns away a Topic that isn't valid base64url: it refused
// "deadlines" with BadWebPushTopic every evening, since no base64 text is 9 characters long, while "chat-1"
// went through. Encoding the tag always gives a valid length, and 32 characters is the most allowed.
function pushTopic(tag: string): string {
  const base64 = btoa(String.fromCharCode(...new TextEncoder().encode(tag)));
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 32);
}

// How long the push service keeps trying a phone that's offline. "Due tomorrow" goes stale overnight, so it's
// dropped after 3 hours. A chat alert, the week summary and the poll are still worth seeing later that day,
// and term wrapped any time in the next few days.
const KEEP_SECONDS: Record<DueRow["kind"], number> = {
  deadlines: 3 * 60 * 60,
  study_buddy: 24 * 60 * 60,
  week: 12 * 60 * 60,
  // "Due today" is still true until the evening
  today: 8 * 60 * 60,
  cooked: 12 * 60 * 60,
  wrapped: 3 * 24 * 60 * 60,
  // Still worth getting days later: the first week of term is when syllabi come out
  new_term: 3 * 24 * 60 * 60,
  // An extension can matter the same day, and is still worth knowing tomorrow
  date_change: 24 * 60 * 60,
  // "Starts in an hour" is wrong once it has started
  session: 60 * 60,
};

// Push one notification to one browser. Returns false if the browser has dropped the subscription.
async function push(target: PushTarget, payload: PushPayload, kind: DueRow["kind"]): Promise<boolean> {
  // A fresh encryption key for every message, as the Web Push spec (RFC 8291) asks
  const server = await webpush.ApplicationServer.new({
    contactInformation: env("VAPID_CONTACT"),
    vapidKeys: await loadVapidKeys(),
  });
  const send = () =>
    server.subscribe(target).pushTextMessage(JSON.stringify(payload), {
      // A chat alert is worth waking the phone for; the rest can wait for the phone to wake up on its own
      urgency: kind === "study_buddy" ? webpush.Urgency.High : webpush.Urgency.Normal,
      ttl: KEEP_SECONDS[kind],
      // A newer push with the same topic replaces one that hasn't been delivered yet
      topic: pushTopic(payload.tag),
    });
  try {
    await send();
    return true;
  } catch (e) {
    if (e instanceof webpush.PushMessageError && [404, 410].includes(e.response.status)) return false;
    // The database has already marked this as sent, so a push service's hiccup (429, 500, a dropped connection)
    // would otherwise lose the reminder for good. One more try a moment later; a second failure is logged.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      await send();
      return true;
    } catch (again) {
      if (again instanceof webpush.PushMessageError && [404, 410].includes(again.response.status)) return false;
      throw again;
    }
  }
}

// "Keep your 9 in a row going." on reminders and the 9am list (streaks_for in 20261208100000_streak_reminders.sql).
// Only for pushes about schoolwork: personal items aren't in the streak. A nice extra, so if the lookup fails
// (say, before that migration has run), the pushes go out without it.
async function addStreaks(rows: DueRow[]) {
  const school = (items: { course: string | null }[]) => items.some((d) => d.course !== null);
  const wanted = rows.filter(
    (row) => (row.kind === "deadlines" && school(row.data.tomorrow)) || (row.kind === "today" && school(row.data.today))
  );
  if (wanted.length === 0) return;
  const { data, error } = await db.rpc("streaks_for", { p_users: [...new Set(wanted.map((row) => row.user_id))] });
  if (error) {
    console.error("streaks_for failed, sending without streaks:", error.message);
    return;
  }
  const streaks = new Map((data as { user_id: string; streak: number }[]).map((s) => [s.user_id, s.streak]));
  for (const row of wanted) {
    if (row.kind === "deadlines" || row.kind === "today") row.data.streak = streaks.get(row.user_id);
  }
}

Deno.serve(async (req) => {
  if (!sameSecret(req.headers.get("x-notify-secret") ?? "", env("NOTIFY_SECRET"))) {
    return new Response("Not allowed", { status: 401 });
  }
  // Apple's push service turns away pushes without a real contact address, so both are required
  const missing = ["VAPID_KEYS", "VAPID_CONTACT"].filter((key) => !env(key));
  if (missing.length > 0) {
    console.error(`${missing.join(" and ")} not set. See the README's Notifications section.`);
    return new Response(`${missing.join(" and ")} not set`, { status: 500 });
  }

  // Everything due right now. The database marks it as sent in the same step, so it never goes out twice.
  // Asked for as one JSON list: the API returns at most 1,000 rows of a table, and the ones past that would be
  // marked as sent without ever being pushed. Before 20261204100000_review_fixes.sql has run, that function
  // doesn't exist yet (nothing was claimed by the failed call), so the older one is used.
  let { data, error } = await db.rpc("claim_due_notifications_json");
  if (error?.code === "PGRST202") ({ data, error } = await db.rpc("claim_due_notifications"));
  if (error) {
    console.error("claim_due_notifications failed:", error.message);
    return new Response(error.message, { status: 500 });
  }

  const rows = (data ?? []) as DueRow[];
  await addStreaks(rows);
  let sent = 0;
  let failed = 0;
  const gone: string[] = [];
  await Promise.all(
    rows.flatMap((row) => {
      // One row that can't be put into words (a kind this deployed copy doesn't know yet) mustn't take every
      // other person's notification down with it
      let payload: PushPayload;
      try {
        payload = composeNotification(row);
        if (!payload) throw new Error(`no wording for kind "${row.kind}"`);
      } catch (e) {
        failed++;
        console.error("Couldn't write a notification:", String(e));
        return [];
      }
      return row.subscriptions.map(async (target) => {
        try {
          if (await push(target, payload, row.kind)) sent++;
          else gone.push(target.endpoint);
        } catch (e) {
          failed++;
          // The push service says why in the response body (Apple sends e.g. {"reason":"BadJwtToken"}),
          // which the error message alone leaves out
          const reason = e instanceof webpush.PushMessageError ? await e.response.text().catch(() => "") : "";
          console.error(`Push to ${new URL(target.endpoint).host} failed:`, String(e), reason);
        }
      });
    })
  );

  // Browsers that unsubscribed or expired: stop trying them.
  // Google's push service can call a subscription "gone" for a few seconds after it's made, so ones saved in the
  // last hour are kept; a really dead one is removed on a later push. (The app re-saves it on every visit.)
  if (gone.length > 0) {
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { error: deleteError } = await db
      .from("push_subscriptions")
      .delete()
      .in("endpoint", gone)
      .lt("updated_at", hourAgo);
    if (deleteError) console.error("Couldn't remove expired subscriptions:", deleteError.message);
  }

  const summary = { notifications: rows.length, sent, failed, expired: gone.length };
  console.log(summary);
  return Response.json(summary);
});
