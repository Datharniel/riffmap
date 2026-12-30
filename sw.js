// Offline support: precache the app, then serve from cache and refresh in the background.
// The FILES list and CACHE name are rewritten by `npm run sw` (tools/build-sw.mjs).
const CACHE = 'riffmap-3444038633';
const FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.webmanifest",
  "./src/app.js",
  "./src/audio.js",
  "./src/dsp.js",
  "./src/song.js",
  "./src/theory/chords.js",
  "./src/theory/keys.js",
  "./src/theory/notes.js",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon.svg",
  "./icons/maskable-512.png",
  "./icons/maskable.svg",
  "./sounds/CREDITS.md",
  "./sounds/guitar/40.mp3",
  "./sounds/guitar/43.mp3",
  "./sounds/guitar/46.mp3",
  "./sounds/guitar/49.mp3",
  "./sounds/guitar/52.mp3",
  "./sounds/guitar/55.mp3",
  "./sounds/guitar/58.mp3",
  "./sounds/guitar/61.mp3",
  "./sounds/guitar/64.mp3",
  "./sounds/guitar/67.mp3",
  "./sounds/guitar/70.mp3",
  "./sounds/guitar/73.mp3",
  "./sounds/guitar/74.mp3",
  "./sounds/manifest.json",
  "./sounds/piano/36.mp3",
  "./sounds/piano/39.mp3",
  "./sounds/piano/42.mp3",
  "./sounds/piano/45.mp3",
  "./sounds/piano/48.mp3",
  "./sounds/piano/51.mp3",
  "./sounds/piano/54.mp3",
  "./sounds/piano/57.mp3",
  "./sounds/piano/60.mp3",
  "./sounds/piano/63.mp3",
  "./sounds/piano/66.mp3",
  "./sounds/piano/69.mp3",
  "./sounds/piano/72.mp3",
  "./sounds/piano/75.mp3",
  "./sounds/piano/78.mp3",
  "./sounds/piano/81.mp3",
  "./sounds/piano/84.mp3",
  "./sounds/piano/87.mp3",
  "./sounds/piano/90.mp3",
  "./sounds/piano/93.mp3",
  "./sounds/piano/96.mp3"
];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never precaches stale files.
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin !== location.origin && !isFont) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: url.origin === location.origin });
      const fresh = fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    }),
  );
});
