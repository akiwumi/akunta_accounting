/*
 * Akunta service worker.
 *
 * What it caches, and only this:
 *   - hashed build assets under /_next/static/ (JS, CSS, fonts)
 *   - the app icons under /icons/
 *   - the public offline page (/offline) and the assets it needs
 *
 * What it never caches: API responses, page HTML other than /offline, React
 * Server Component payloads, images from /_next/image, anything that is not
 * a plain same-origin GET. Financial data must not be left on a shared phone.
 *
 * Updates: the page registers /sw.js?v=<build>. A new build means a new
 * script URL, so the browser installs a new worker that waits. The page shows
 * "new version available" and, when the person taps reload, posts
 * SKIP_WAITING. Old caches are removed when the new worker activates.
 */

const VERSION = new URL(self.location.href).searchParams.get("v") || "1";
const CACHE_PREFIX = "akunta-static-";
const CACHE_NAME = CACHE_PREFIX + VERSION;
const OFFLINE_URL = "/offline";
const PRECACHE = ["/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png"];
const MAX_ENTRIES = 250;

const isStaticAsset = (url) =>
  url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/");

async function cacheOfflinePage(cache) {
  // No cookies: the cached copy must not depend on who is signed in.
  const response = await fetch(OFFLINE_URL, { credentials: "omit", cache: "reload" });
  // A redirect (for example to /login) is not the offline page, and a
  // redirected response cannot answer a navigation anyway.
  if (!response.ok || response.redirected || response.type !== "basic") return;

  const html = await response.clone().text();
  await cache.put(OFFLINE_URL, response);

  const assets = new Set();
  for (const match of html.matchAll(/\/_next\/static\/[^"'\s)\\<>]+/g)) assets.add(match[0]);
  await Promise.all(
    [...assets].map((asset) =>
      cache.add(asset).catch(() => {
        /* a missing chunk only makes the offline page plainer */
      })
    )
  );
}

async function trimCache(cache) {
  const keys = await cache.keys();
  const offlineKey = new URL(OFFLINE_URL, self.location.origin).href;
  const removable = keys.filter((request) => request.url !== offlineKey);
  const excess = removable.length - MAX_ENTRIES;
  if (excess <= 0) return;
  // cache.keys() returns insertion order, so the oldest go first.
  await Promise.all(removable.slice(0, excess).map((request) => cache.delete(request)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {})));
      try {
        await cacheOfflinePage(cache);
      } catch {
        /* offline at install time; the page falls back to the browser's own error */
      }
    })()
  );
  // No skipWaiting here: an update waits until the person chooses to reload.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Pages: always from the network, never stored. Offline, show /offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const offline = await cache.match(OFFLINE_URL);
        return offline || Response.error();
      })
    );
    return;
  }

  // Hashed build assets and icons: cache first. Their URLs change when their content does.
  if (isStaticAsset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === "basic") {
          event.waitUntil(cache.put(request, response.clone()).then(() => trimCache(cache)));
        }
        return response;
      })()
    );
  }

  // Everything else (API calls, RSC payloads, images) goes straight to the network.
});
