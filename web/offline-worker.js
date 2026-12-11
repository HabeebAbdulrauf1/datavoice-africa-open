/* global self, caches, fetch */
const cacheName = 'datavoice-contributor-shell-v4';
const shell = ['/contributor', '/contributor.css', '/contributor.js', '/contributor-copy.js', '/queue.js'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)));
});

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.delete('datavoice-contributor-shell-v2'),
    caches.delete('datavoice-contributor-shell-v3'),
    self.clients.claim(),
  ]));
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search
    || !shell.includes(url.pathname)) return;
  event.respondWith(caches.open(cacheName).then(cache =>
    cache.match(url.pathname).then(cached => cached ?? fetch(event.request))));
});
