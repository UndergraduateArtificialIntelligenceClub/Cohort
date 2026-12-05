// Cohort's service worker: shows push notifications and keeps the number on the app icon up to date.
// It caches no pages or files, so the app always loads fresh from the network like before. Its one cache entry
// is the push subscription details it needs when the browser renews it (pushsubscriptionchange below).
// Pushes come from supabase/functions/send-notifications; each one is JSON: { title, body, url, tag, badge }.
// Registered in src/main.tsx. Plain JavaScript in public/, so Vite serves it as-is at /sw.js.

// Take over straight away when a new version is deployed, instead of waiting for every tab to close
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Not JSON: still show something, since browsers require every push to show a notification
  }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title || "Cohort", {
        body: data.body || "",
        icon: "/icon-192.png",
        // Same tag replaces the older notification (one per chat, one for deadlines). renotify buzzes again.
        tag: data.tag,
        renotify: Boolean(data.tag),
        data: { url: data.url || "/" },
      }),
      setBadge(data.badge),
    ])
  );
});

// The red number on the app icon: unread study buddy chats. Not every browser can (see lib/notifications.ts).
function setBadge(count) {
  if (typeof count !== "number" || !("setAppBadge" in self.navigator)) return Promise.resolve();
  const update = count > 0 ? self.navigator.setAppBadge(count) : self.navigator.clearAppBadge();
  return update.catch(() => {});
}

// The browser replaced this device's push subscription on its own (Firefox when its push service resets, Chrome
// when one expires). The server only knows the old address, which now answers "gone", so without this reminders
// stop until Cohort is opened again (#51). There's no login in here, so renew_push_subscription (in
// 20261209100000_renew_push_subscription.sql) takes the old subscription's secret as proof instead.
// lib/notifications.ts leaves what's needed in Cache Storage each time it saves the subscription.
const PUSH_CACHE = "cohort-push";
const PUSH_RECORD = "/push-subscription.json";

self.addEventListener("pushsubscriptionchange", (event) => event.waitUntil(renewSubscription(event)));

async function renewSubscription(event) {
  const cache = await caches.open(PUSH_CACHE);
  const saved = await cache.match(PUSH_RECORD);
  // Notifications are off on this device, or haven't been saved since this was added
  if (!saved) return;
  const record = await saved.json();
  const sub =
    event.newSubscription ??
    (await self.registration.pushManager.getSubscription()) ??
    (await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlBytes(record.vapidKey) }));
  const { endpoint, keys } = sub.toJSON();
  if (endpoint === record.endpoint && keys.auth === record.auth) return;
  const response = await fetch(record.rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: record.key, Authorization: `Bearer ${record.key}` },
    body: JSON.stringify({
      p_old_endpoint: record.endpoint,
      p_old_auth: record.auth,
      p_endpoint: endpoint,
      p_p256dh: keys.p256dh,
      p_auth: keys.auth,
    }),
  });
  // False means the server no longer had the old one; the app saves the new one next time it's opened
  if (response.ok && (await response.json()) === true) {
    await cache.put(PUSH_RECORD, new Response(JSON.stringify({ ...record, endpoint, auth: keys.auth })));
  }
}

function base64UrlBytes(text) {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

// Tapping a notification: bring Cohort to the front on the right page, or open it
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  const path = target.pathname + target.search;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        // The app switches page itself (components/NotificationListener.tsx), so it doesn't reload
        open.postMessage({ type: "cohort:open", path });
        return;
      }
      await self.clients.openWindow(path);
    })()
  );
});
