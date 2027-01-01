/* Longevity service worker â€” app shell offline, network-first API, cached images. */
const VERSION = "lg-v9";
const SHELL = [
  "./",
  "./static/styles.css?v=9",
  "./static/app.js?v=9",
  "./manifest.webmanifest",
  "./static/icons/icon.svg",
  "./static/icons/icon-192.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION + "-shell").then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw err;
  }
}

async function staleWhileRevalidate(req, cacheName, maxEntries = 300) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  const net = fetch(req)
    .then(async (res) => {
      if (res.ok || res.type === "opaque") {
        await cache.put(req, res.clone());
        const keys = await cache.keys();
        if (keys.length > maxEntries) await cache.delete(keys[0]);
      }
      return res;
    })
    .catch(() => hit);
  return hit || net;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Navigations: serve fresh shell, fall back to cache offline
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(() => caches.match("./")));
    return;
  }

  if (url.origin === location.origin) {
    if (url.pathname.includes("/data/meta.json") || url.pathname.includes("/data/catalog.json")) {
      e.respondWith(networkFirst(req, VERSION + "-data"));
      return;
    }
    if (url.pathname.includes("/data/p/") || url.pathname.includes("/data/barcodes.json")) {
      e.respondWith(staleWhileRevalidate(req, VERSION + "-data", 200));
      return;
    }
    if (url.pathname.startsWith("/api/products/") || url.pathname === "/api/meta") {
      e.respondWith(networkFirst(req, VERSION + "-api"));
      return;
    }
    if (url.pathname.startsWith("/api/")) return; // live search / barcode: always network
    e.respondWith(staleWhileRevalidate(req, VERSION + "-shell", 50));
    return;
  }

  // Product images & fonts & scanner library
  if (req.destination === "image" || url.hostname.includes("fonts.") || url.hostname.includes("jsdelivr")) {
    e.respondWith(staleWhileRevalidate(req, VERSION + "-assets", 400));
  }
});
