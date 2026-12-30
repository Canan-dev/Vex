/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();

precacheAndRoute(self.__WB_MANIFEST);

// SPA offline navigation fallback
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));

// Discreet Web Push handler: NEVER shows sender names or message content
self.addEventListener('push', (event: PushEvent) => {
  event.waitUntil(
    self.registration.showNotification('Vex', {
      body: 'New sealed message',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: 'vex-sealed',
      data: { url: '/?tab=inbox' },
    } as NotificationOptions)
  );
});

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close();
  const targetUrl = (event.notification.data as { url?: string } | undefined)?.url ?? '/?tab=inbox';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.postMessage({ type: 'vex:open-inbox' });
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
