// Offline support. VERSION is the fingerprint of FILES; `node test.js` prints the right value.
const VERSION = '5675e015';
const CACHE = `partywords-${VERSION}`;
const FILES = ['index.html', 'logic.js', 'link.js', 'peerjs.min.js', 'app.js', 'words.json', 'manifest.json',
  'icon-180.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    // cache: 'reload' skips the phone's HTTP cache. The GitHub Pages CDN can still hand out
    // a mix of old and new files for a few minutes after a push, so check the fingerprint:
    // a mixed or broken set fails the install and the phone keeps the version it has.
    const res = await Promise.all(FILES.map((f) => fetch(f, { cache: 'reload' })));
    if (!res.every((r) => r.ok)) throw new Error('download failed');
    const all = await new Blob(await Promise.all(res.map((r) => r.clone().arrayBuffer()))).arrayBuffer();
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))]
      .map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 8);
    if (hash !== VERSION) throw new Error(`files are ${hash}, sw.js expects ${VERSION}`);
    const cache = await caches.open(CACHE);
    await cache.put('./', res[0].clone());
    await Promise.all(FILES.map((f, i) => cache.put(f, res[i])));
  })());
});

// The new version waits until the page asks for it, between turns (see app.js).
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  // Only delete our own old caches: other apps may share this web address.
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((k) => k.startsWith('partywords-') && k !== CACHE)
    .map((k) => caches.delete(k)))));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(CACHE)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
