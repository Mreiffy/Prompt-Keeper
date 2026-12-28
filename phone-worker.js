// CACHE and ASSETS are supplied by the phone server from its static file list.
// A failed installation must leave the previous complete shell usable.
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const requests = ASSETS.map(path => new Request(new URL(path, self.location.origin), {
      cache: "no-store", credentials: "omit", redirect: "error",
    }));
    const cache = await caches.open(CACHE);
    // Re-registering under another installation URL may have exactly the
    // same asset set. Keep a complete existing cache intact on a flaky link.
    const complete = await Promise.all(requests.map(request => cache.match(request)));
    if (complete.every(response => response?.headers.get("X-Prompt-Keeper-Asset") === "phone"))
      return self.skipWaiting();
    // Consume each body as it arrives. Some browsers limit the number of
    // outstanding requests while a service worker is installing.
    const results = await Promise.allSettled(requests.map(async request => {
      const response = await fetch(request);
      if (!response.ok || response.headers.get("X-Prompt-Keeper-Asset") !== "phone")
        throw new Error("Unexpected app response");
      await cache.put(request, response);
    }));
    if (results.some(result => result.status === "rejected")) {
      await caches.delete(CACHE);
      throw new Error("Incomplete Prompt Keeper app");
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("prompt-keeper-phone-") && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.search || !ASSETS.includes(url.pathname)) return;
  // In particular, never cache API responses, QR fragments or request headers.
  event.respondWith((async () => {
    const hit = await caches.match(url.pathname, { cacheName: CACHE });
    return hit || fetch(request);
  })());
});
