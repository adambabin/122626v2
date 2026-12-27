/*
 * VG18 service worker: makes the game playable offline once it has been
 * opened (or added to the Home Screen) while online.
 *
 * - The page itself is fetched network-first, so a new release shows up on
 *   the next launch with a connection, and falls back to the cached copy.
 * - Everything else (the hashed script and stylesheet, icons, manifest) is
 *   served cache-first; those files never change under the same name.
 *
 * All URLs are relative so this works from any sub-path (GitHub Pages).
 */
const CACHE = 'vg18-v1';
const SHELL = './index.html';
const STATIC = ['./manifest.webmanifest', './icons/icon-180.png', './icons/icon-192.png'];
// The files are identical for every client, so a `Vary` header (some hosts
// send `Vary: Origin`) must not turn a cache hit into a miss when offline.
const ANY = { ignoreVary: true };

/** Caches the page plus every build asset it references, and drops assets it no longer uses. */
async function storeShell(response) {
  const cache = await caches.open(CACHE);
  const html = await response.clone().text();
  await cache.put(SHELL, response);
  const wanted = new Set();
  for (const match of html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)) {
    wanted.add(new URL(match[1], self.registration.scope).href);
  }
  for (const request of await cache.keys()) {
    if (request.url.includes('/assets/') && !wanted.has(request.url)) await cache.delete(request);
  }
  await Promise.all(
    [...wanted].map(async (url) => {
      if (!(await cache.match(url, ANY))) await cache.add(url);
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(STATIC);
      const response = await fetch(SHELL, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`Shell fetch failed: ${response.status}`);
      await storeShell(response);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          if (fresh.ok) event.waitUntil(storeShell(fresh.clone()).catch(() => undefined));
          return fresh;
        } catch {
          return (await caches.match(SHELL, ANY)) ?? Response.error();
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await caches.match(request, ANY);
      if (cached) return cached;
      const fresh = await fetch(request);
      if (fresh.ok) {
        const cache = await caches.open(CACHE);
        event.waitUntil(cache.put(request, fresh.clone()));
      }
      return fresh;
    })(),
  );
});
