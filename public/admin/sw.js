// POWERHOUSE Team – Service Worker für Push-Benachrichtigungen
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "POWERHOUSE", {
    body: d.body || "", tag: d.tag || undefined, renotify: !!d.tag,
    icon: "/admin/icon-192.png", badge: "/admin/icon-192.png",
    data: { url: d.url || "/admin/" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/admin/", self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) if (c.url.startsWith(self.location.origin + "/admin/")) { await c.focus(); c.postMessage({ open: url }); return; }
    await self.clients.openWindow(url);
  })());
});
