// Service worker minimal : l'interface s'ouvre hors ligne. Aucune donnée (API, Spotify, connexion) n'est mise en cache.
const CACHE = 'sillon-v1';
const SCOPE = new URL(self.registration.scope).pathname;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sillon-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Une nouvelle version de la page rend les anciens fichiers inutiles : on ne garde que ceux qu'elle cite. */
async function savePage(res) {
  const cache = await caches.open(CACHE);
  const html = await res.clone().text();
  for (const req of await cache.keys()) {
    const name = new URL(req.url).pathname;
    if (name.includes('/assets/') && !html.includes(name)) await cache.delete(req);
  }
  await cache.put(SCOPE, res);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(SCOPE)) return;
  const path = url.pathname.slice(SCOPE.length);
  if (/^(api|auth|healthz|callback)(\/|$)/.test(path)) return;

  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok && path === '') e.waitUntil(savePage(res.clone()));
          return res;
        })
        .catch(async () => (await caches.match(SCOPE)) ?? Response.error()),
    );
  } else if (path.startsWith('assets/')) {
    // Le nom contient une empreinte du contenu : ce qui est en cache est toujours bon.
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ??
          fetch(e.request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
            }
            return res;
          }),
      ),
    );
  }
});
