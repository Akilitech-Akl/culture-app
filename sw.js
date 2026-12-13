/* Culture — Service Worker : coque hors-ligne + notifications push.
   La section STAMP est réécrite automatiquement au déploiement par tools/build.mjs
   (nouvelle version à chaque déploiement => mise à jour propre chez les utilisateurs). */

/*STAMP:START*/
const VERSION = '397b75053647';
const PRECACHE = ["./","assets/emblem.jpg","config.js","css/app.css","css/modules.css","icons/apple-touch-icon.png","icons/favicon-32.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","index.html","js/app.js","js/core/alerts.js","js/core/auth.js","js/core/cache.js","js/core/data.js","js/core/dom.js","js/core/i18n.js","js/core/icons.js","js/core/install.js","js/core/push.js","js/core/router.js","js/core/shell.js","js/core/state.js","js/core/supabase.js","js/core/theme.js","js/core/ui.js","js/core/util.js","js/i18n/en.js","js/i18n/fr.js","js/theme-boot.js","js/vendor/supabase.js","js/views/announcements.js","js/views/calendar.js","js/views/chat.js","js/views/files.js","js/views/finance.js","js/views/home.js","js/views/office.js","js/views/reports.js","js/views/requests.js","js/views/settings.js","js/views/tasks.js","js/views/team.js","manifest.webmanifest"];
/*STAMP:END*/

const SHELL_CACHE = `culture-shell-${VERSION}`;
const RUNTIME_CACHE = `culture-runtime-${VERSION}`;
const CDN_HOSTS = ['cdn.jsdelivr.net'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(PRECACHE.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    try { await cache.add(new Request('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js', { mode: 'cors' })); } catch { /* sera mis en cache à la première utilisation */ }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => ![SHELL_CACHE, RUNTIME_CACHE].includes(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Jamais de cache pour l'API / le temps réel / le stockage Supabase (données privées)
  if (url.hostname.endsWith('.supabase.co') || url.hostname.endsWith('.supabase.in')) return;

  // Bibliothèque CDN : cache d'abord
  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith((async () => {
      const cached = await caches.match(req);
      if (cached) return cached;
      const res = await fetch(req);
      if (res.ok) (await caches.open(SHELL_CACHE)).put(req, res.clone());
      return res;
    })());
    return;
  }
  if (url.origin !== location.origin) return;

  // Navigation : réseau d'abord, repli sur la coque en cache (SPA)
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const c = await caches.open(SHELL_CACHE); c.put('index.html', res.clone());
        return res;
      } catch {
        return (await caches.match('index.html')) || (await caches.match('./')) || Response.error();
      }
    })());
    return;
  }

  // Fichiers statiques : cache d'abord, rafraîchi en arrière-plan
  event.respondWith((async () => {
    const cached = await caches.match(req);
    const network = fetch(req).then(async (res) => {
      if (res.ok && res.type === 'basic') (await caches.open(RUNTIME_CACHE)).put(req, res.clone());
      return res;
    }).catch(() => null);
    return cached || (await network) || Response.error();
  })());
});

// ---------- Notifications push ----------
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'Culture', body: event.data ? event.data.text() : '' }; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const focused = wins.some((c) => c.visibilityState === 'visible' && c.focused);
    wins.forEach((c) => c.postMessage({ type: 'push-received', data }));
    // Chrome/Firefox tolèrent l'absence de notification quand l'app est au premier plan (le toast interne suffit).
    // Safari (iPhone/iPad/Mac) EXIGE une notification à chaque push, sinon il révoque l'abonnement.
    const ua = self.navigator.userAgent || '';
    const canStaySilent = /Chrome|Firefox/.test(ua) && !/iPhone|iPad|iPod/.test(ua);
    if (focused && canStaySilent) return;
    // Une annonce reste à l'écran jusqu'à ce que la personne la touche, avec une vibration plus marquée
    const important = data.type === 'announcement';
    await self.registration.showNotification(data.title || 'Culture', {
      body: data.body || '',
      icon: 'icons/icon-192.png',
      badge: 'icons/favicon-32.png',
      tag: data.tag || undefined,
      renotify: !!data.tag,
      requireInteraction: important,
      data: { url: data.url || '#/home' },
      vibrate: important ? [300, 120, 300, 120, 300] : [80, 40, 80],
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '#/home';
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of wins) {
      if ('focus' in c) {
        await c.focus();
        c.postMessage({ type: 'navigate', url: target });
        return;
      }
    }
    await self.clients.openWindow('./' + target);
  })());
});
