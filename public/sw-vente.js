// Lets the "Nouvelle vente" page open without internet. Everything else always comes from the
// network. The cache is filled by lib/page-hors-ligne.ts: keep both names in step.
const CACHE = "vente-hors-ligne-page";
const PAGE  = "/admin/ventes/nouvelle";
const WAIT_MS = 8000; // Wi-Fi without internet behind it: do not wait for ever

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

// Unlike caches.open, does not create the cache again once it has been erased
const kept = key => caches.match(key, { cacheName: CACHE, ignoreVary: true });

async function openSale(request) {
  const saved = await kept(PAGE);
  if (!saved) return fetch(request);
  let timer;
  const tooLong = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), WAIT_MS); });
  try {
    return await Promise.race([fetch(request), tooLong]);
  } catch {
    return saved;
  } finally {
    clearTimeout(timer);
  }
}

/** Other admin pages need the internet: without it, the sale page is the only one that works. */
async function openOther(request) {
  try {
    return await fetch(request);
  } catch (err) {
    if (await kept(PAGE)) return Response.redirect(new URL(PAGE, self.location.origin).href, 302);
    throw err;
  }
}

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    if (url.pathname === PAGE) event.respondWith(openSale(request));
    else if (/^\/admin(\/|$)/.test(url.pathname) && url.pathname !== "/admin/login") event.respondWith(openOther(request));
  } else if (url.pathname.startsWith("/_next/static/")) {
    // The names of these files change with their content: a kept one is never out of date
    event.respondWith(kept(url.pathname).then(file => file || fetch(request)));
  }
});

// ── Notifications (sent by backend/lib/notifications.ts) ─────────────────────
self.addEventListener("push", event => {
  let message = {};
  try { message = event.data?.json() ?? {}; } catch { /* shown without its text */ }
  event.waitUntil(self.registration.showNotification(message.titre || "Togolese Shop", {
    body: message.texte || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: message.tag || undefined,
    renotify: Boolean(message.tag),
    data: { url: message.url },
  }));
});

// An iPhone may open the app on its first page, whatever the address asked for. The page to show
// is therefore noted first, and the app goes there by itself (lib/notifications-appareil.ts:
// keep the names in step).
const CLIC = "notification-ouverte", NOTE = "/page";
const pause = ms => new Promise(done => setTimeout(done, ms));
const ATTENTE_MS = 2000; // an iPhone may refuse to show the app, or never answer
const auPlus = action => Promise.race([action, pause(ATTENTE_MS)]).catch(() => {});
const PREVENIR = { type: "notification-ouverte" };
const pagesAdmin = async () => (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
  .filter(p => /^\/admin(\/|$)/.test(new URL(p.url).pathname));

async function ouvrir(url) {
  const pages = await pagesAdmin();
  // A sale being typed must not be replaced
  const libre = pages.find(p => !new URL(p.url).pathname.startsWith(PAGE));
  if (pages.length && !libre) {
    // An iPhone has a single window: opening another one would replace the sale
    return /iPhone|iPad|iPod/.test(self.navigator.userAgent) ? pages[0].focus() : self.clients.openWindow(url.href);
  }

  const note = new Response(JSON.stringify({ page: url.pathname + url.search, date: Date.now() }));
  await caches.open(CLIC).then(cache => cache.put(NOTE, note)).catch(() => {});
  // Told before the app is shown: the answer of the iPhone must not hold the page back
  libre?.postMessage(PREVENIR);
  await auPlus(libre ? libre.focus() : self.clients.openWindow(url.href));
  for (const page of await pagesAdmin()) page.postMessage(PREVENIR);
  if (!libre) return;

  // Still there: the page has no reader (signed out, or opened before this version)
  await pause(1500);
  if (await caches.match(NOTE, { cacheName: CLIC })) await libre.navigate(url.href).catch(() => {});
}

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/admin", self.location.origin);
  if (url.origin !== self.location.origin || !/^\/admin(\/|$)/.test(url.pathname)) return;
  event.waitUntil(ouvrir(url));
});
