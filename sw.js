// Offline support. Bump CACHE on every release, or phones keep the old files.
const CACHE = 'partywords-v1';
const FILES = ['./', 'index.html', 'logic.js', 'app.js', 'words.json', 'manifest.json',
  'icon-180.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  // cache: 'reload' bypasses the browser's HTTP cache so a release is never half old.
  e.waitUntil(caches.open(CACHE).then((c) =>
    c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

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
