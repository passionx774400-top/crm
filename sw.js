/* MA Social CRM — service worker (prototype).
   Versioned cache: index.html registers this file as sw.js?v=N, where N is the
   icon/branding version from settings. A new N installs a new worker with a new
   cache name, and old caches are deleted on activate, so an updated logo or app
   icon is never served from a stale cache. */
const VERSION = new URL(self.location).searchParams.get('v') || '1';
const CACHE = 'macrm-shell-v' + VERSION;
const SHELL = ['/', '/index.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('macrm-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* /api/* (config, admin actions, manifest, icons) is never cached by the worker.
   App page: network first (always picks up new deploys); if the network hasn't answered in 5 s
   and a saved copy exists, the saved copy is shown so the CRM still opens on a slow connection.
   CDN libraries / fonts (versioned URLs that never change): kept on the device after the first
   download, so a reload doesn't fetch them again. Supabase data and auth always go to the network. */
const CDN_CACHE = 'macrm-cdn-v1';
const CDN = ['cdn.jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);

  if (CDN.includes(u.hostname)) {
    event.respondWith(caches.open(CDN_CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  if (u.origin !== self.location.origin || u.pathname.startsWith('/api/')) return;

  const net = fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  });
  const saved = () => caches.match(req).then((r) => r || (req.mode === 'navigate' ? caches.match('/index.html') : null));
  event.respondWith(new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done && r) { done = true; resolve(r); } };
    const timer = setTimeout(() => saved().then(finish), 5000);
    net.then((r) => { clearTimeout(timer); finish(r); })
      .catch(() => { clearTimeout(timer); saved().then((r) => { if (r) finish(r); else { done = true; resolve(Response.error()); } }); });
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/#tasks';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.navigate?.(url).catch(() => {});
          return c.focus();
        }
      }
      return clients.openWindow(url);
    })
  );
});
