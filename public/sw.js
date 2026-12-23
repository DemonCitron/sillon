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

// Notifications envoyées par un serveur Sillon : sorties, playlists prêtes, bilan du mois…
self.addEventListener('push', (e) => {
  let m = {};
  try {
    m = e.data.json();
  } catch {
    // Message illisible : le navigateur exige quand même d'afficher quelque chose.
  }
  e.waitUntil(
    self.registration.showNotification(m.title || 'Sillon', { body: m.body || '', icon: `${SCOPE}icon-192.png`, lang: 'fr', data: { url: m.url || SCOPE } }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url ?? SCOPE, location.origin);
  e.waitUntil(
    (async () => {
      // Une page de Sillon : on reprend la fenêtre déjà ouverte. Une playlist : son lien s'ouvre dans Spotify.
      if (url.origin === location.origin) {
        const [page] = await self.clients.matchAll({ type: 'window' });
        if (page) {
          try {
            await page.navigate(url.href);
            return await page.focus();
          } catch {
            // Fenêtre pas encore reliée à ce service worker : on en ouvre une.
          }
        }
      }
      return self.clients.openWindow(url.href);
    })(),
  );
});
