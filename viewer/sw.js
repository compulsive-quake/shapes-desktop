// Shapes service worker: shows notifications while the tab is in the background and brings the tab forward on a click.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const data = e.notification.data || {};
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = list.find(c => new URL(c.url).origin === self.location.origin);
    if (c) { await c.focus(); c.postMessage({ shapesNotification: data }); }
    else await self.clients.openWindow('/?event=' + encodeURIComponent(data.id || ''));
  })());
});
// Web Push (viewer/push.js): an event while no Shapes tab is in front. A visible Shapes tab shows its own pop-up and
// sound, so this one stays quiet then; a hidden tab's pop-up and this one share the event id as tag, so only one shows.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Shapes', body: e.data?.text() || '' }; }
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (list.some(c => c.visibilityState === 'visible' && new URL(c.url).origin === self.location.origin)) return;
    await self.registration.showNotification(`Shapes: ${d.title || 'printer'}`, { body: d.body || '', tag: d.id || undefined, data: d, icon: '/viewer/favicon.svg', requireInteraction: !!d.urgent, renotify: !!d.urgent });
  })());
});
