/* Agendact — copie hors-ligne de l'app et des médias du compte. */
const SHELL = "agendact-shell-v12";
const MEDIA = "agendact-media-v1";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    const urls = ["/", "/index.html", "/display.html", "/css/app.css", "/css/display.css", "/js/app.js", "/manifest.json", "/favicon.ico", "/icon.png"];
    await Promise.all(urls.map(async (u) => {
      try {
        const res = await fetch(u, { cache: "reload" });
        if (res.ok) await cache.put(u, res);
      } catch { /* ressource optionnelle */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, MEDIA]);
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (p === "/api/state" || p === "/api/health" || p === "/cloud.json") return;
  if (p.startsWith("/api/images/")) {
    event.respondWith(cacheFirst(req, MEDIA));
    return;
  }
  event.respondWith(networkFirst(req, SHELL));
});

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req, name) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return hit;
    if (req.mode === "navigate") {
      const home = await cache.match("/index.html");
      if (home) return home;
    }
    throw err;
  }
}
