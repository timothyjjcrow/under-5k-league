// Phone alerts (docs/features/phone-alerts.md). This worker only shows a
// notification, opens its page and sends a check-in answered on it: it never
// handles a page load, so it can't serve an old page or slow one down.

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
  // A kickoff, on this phone's own clock.
  if (message.when) {
    const at = new Date(message.when).toLocaleString([], {
      weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    });
    body = `${at} \u00b7 ${body}`;
  }
  const { checkin } = message;
  event.waitUntil(self.registration.showNotification(message.title || "GGD2L", {
    body,
    icon: message.icon,
    tag: message.tag,
    renotify: !!message.tag,
    requireInteraction: !!message.acceptBy,
    // Android shows these; an iPhone doesn't, and a tap opens the match.
    actions: checkin ? [
      { action: "IN", title: "I'm in" },
      ...checkin.canDecline ? [{ action: "OUT", title: "Can't play" }] : [],
    ] : [],
    data: { url: message.url, icon: message.icon, checkin },
  }));
});

/** Answer without opening the site, and say on the phone what was saved. */
async function answer(status, notification) {
  const { checkin, url, icon } = notification.data;
  const { matchId, revision, userId } = checkin;
  let title = "That didn't go through";
  let body = "Tap to answer on the match page.";
  try {
    const reply = await fetch("/api/checkin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ matchId, revision, userId, status }),
      signal: AbortSignal.timeout(20_000),
    });
    const said = await reply.json();
    if (reply.ok) {
      title = status === "IN" ? "You're in" : "You're marked as out";
      body = said.message;
    } else if (said.error) body = said.error;
  } catch {}
  await self.registration.showNotification(title, {
    body, icon, tag: notification.tag, silent: true, data: { url },
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action && event.notification.data?.checkin) {
    event.waitUntil(answer(event.action, event.notification));
    return;
  }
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
