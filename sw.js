/* Время и дни — service worker: офлайн-режим и уведомления */
const CACHE = "tc-v1", DATA = "tc-data";
const SHELL = ["./", "index.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== DATA).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const u = new URL(e.request.url);
  const fonts = /fonts\.(googleapis|gstatic)\.com$/.test(u.host);
  if (u.origin !== location.origin && !fonts) return;
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res && (res.ok || res.type === "opaque")) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match("index.html")))
  );
});

/* Приложение присылает расписание, чтобы воркер мог показать уведомление, когда оно закрыто */
self.addEventListener("message", e => {
  const d = e.data;
  if (d && d.type === "sched") e.waitUntil(caches.open(DATA).then(c => c.put("sched.json", new Response(JSON.stringify(d.data)))));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    for (const c of cs) if ("focus" in c) return c.focus();
    return self.clients.openWindow("./");
  }));
});

async function checkDue() {
  const c = await caches.open(DATA);
  const r = await c.match("sched.json");
  if (!r) return;
  const { alarms = [], events = [] } = await r.json();
  const sr = await c.match("shown.json");
  const shown = sr ? await sr.json() : {};
  const now = Date.now();
  const fire = async (key, title, body) => {
    if (shown[key]) return;
    shown[key] = now;
    await self.registration.showNotification(title, {
      body, tag: key, requireInteraction: true, vibrate: [500, 200, 500, 200, 800],
      icon: "icons/icon-192.png", badge: "icons/icon-192.png"
    });
  };
  for (const e of events) {
    if (e.allday || e.done) continue;
    const t = e.ts - (e.lead || 0) * 60000;
    if (now >= t && now < e.ts + 3 * 3600000) await fire("e" + e.id + "_" + e.ts, e.title, new Date(e.ts).toLocaleString());
  }
  for (const a of alarms) {
    if (!a.on) continue;
    const [h, m] = a.time.split(":").map(Number);
    const d = new Date(); d.setHours(h, m, 0, 0);
    const t = d.getTime();
    if (now >= t && now < t + 30 * 60000) await fire("a" + a.id + "_" + d.toDateString(), a.label || "Будильник", a.time);
  }
  for (const k of Object.keys(shown)) if (now - shown[k] > 2 * 86400000) delete shown[k];
  await c.put("shown.json", new Response(JSON.stringify(shown)));
}
self.addEventListener("periodicsync", e => { if (e.tag === "tc-check") e.waitUntil(checkDue()); });
self.addEventListener("push", e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) {}
  e.waitUntil(self.registration.showNotification(d.title || "Время и дни", { body: d.body || "", icon: "icons/icon-192.png", requireInteraction: true }));
});
