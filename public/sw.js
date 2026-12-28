// Phone alerts (docs/features/phone-alerts.md). This worker only shows a
// notification and opens its page: it never handles a page load, so it can't
// serve an old page or slow one down.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data.json(); } catch {}
  let body = message.body || "";
  // A clock is running: say what is left when it arrives, not when it was sent.
  if (message.acceptBy) {
    const left = Math.round((message.acceptBy - Date.now()) / 1000);
    body = left > 0
      ? `Accept within ${left} seconds or you lose your place.`
      : "The time to accept ran out before this arrived.";
  }
  event.waitUntil(self.registration.showNotification(message.title || "GGD2L", {
    body,
    icon: message.icon,
    tag: message.tag,
    renotify: !!message.tag,
    requireInteraction: !!message.acceptBy,
    data: { url: message.url },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const asked = new URL(event.notification.data?.url || "/", self.location.origin);
  const url = asked.origin === self.location.origin ? asked.href : self.location.origin;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // The page already open there comes to the front; else any open one goes.
    const page = open.find((client) => client.url === url) || open[0];
    if (!page) return self.clients.openWindow(url);
    await page.focus();
    if (page.url !== url) await page.navigate(url).catch(() => self.clients.openWindow(url));
  })());
});
