const CACHE = 'cyberboss-shell-v14';
const NOTICES = 'cyberboss-notices-v1';
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(['/', '/app.js', '/style.css', '/views.css', '/graph.css', '/goals.css', '/habits.css', '/decision-matrix.css', '/icon.svg', '/manifest.webmanifest'])));
  self.skipWaiting();
});
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('cyberboss-shell-') && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
let noticeChain = Promise.resolve();
async function mayDisplay(id) {
  try {
    const response = await fetch(`/api/notifications/display?id=${encodeURIComponent(id)}`, {
      headers: { 'X-Cyberboss': 'desktop' }, cache: 'no-store',
    });
    if (response.ok) return (await response.json()).allowed;
  } catch {
    // Previously issued pushes can arrive after the local service has closed.
  }
  return true;
}
function notify(data) {
  noticeChain = noticeChain.catch(() => {}).then(async () => {
    if (!data?.id) return;
    const cache = await caches.open(NOTICES);
    const key = new Request(`${self.location.origin}/notice/${encodeURIComponent(data.id)}`);
    if (await cache.match(key) || !await mayDisplay(data.id)) return;
    await self.registration.showNotification(data.title || 'CyberBoss', {
      body: data.body || '', tag: data.id, icon: '/icon.svg', data: { url: `/#reminder=${encodeURIComponent(data.id)}` },
    });
    await cache.put(key, new Response('shown'));
    const entries = await cache.keys();
    for (const old of entries.slice(0, Math.max(0, entries.length - 1000))) await cache.delete(old);
  });
  return noticeChain;
}
self.addEventListener('push', event => {
  let data; try { data = event.data.json(); } catch { return; }
  event.waitUntil(notify(data));
});
self.addEventListener('message', event => {
  if (event.data?.type === 'notify') event.waitUntil(notify(event.data.message));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const candidates = windows.filter(client => {
      const url = new URL(client.url);
      return url.origin === target.origin && url.pathname === '/';
    });
    const existing = candidates.find(client => client.focused) || candidates[0];
    if (!existing) { await self.clients.openWindow(target.href); return; }
    try { await existing.focus(); } catch { await self.clients.openWindow(target.href); return; }
    const params = new URLSearchParams(target.hash.slice(1)), id = params.get('reminder') || params.get('message');
    if (id) {
      // An already loaded workbench can open the reminder above the user's current page and drafts.
      const received = await new Promise(resolve => {
        const channel = new MessageChannel();
        const finish = ok => { clearTimeout(timer); channel.port1.close(); resolve(ok); };
        const timer = setTimeout(() => finish(false), 800);
        channel.port1.onmessage = () => finish(true);
        try { existing.postMessage({type:'open-reminder', id}, [channel.port2]); } catch { finish(false); }
      });
      if (received) return;
    }
    if (!await existing.navigate(target.href).catch(() => null)) await self.clients.openWindow(target.href);
  })());
});
