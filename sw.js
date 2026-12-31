/*
  Offline support. Each release has its own cache name: bump VERSION when you publish changes.
  A new version downloads in the background, then waits until the user taps "Update" in the app,
  so a page never runs a mix of old and new files.
*/
const VERSION = '0.9.1';
const CACHE = 'ironsignal-' + VERSION;
const SHELL = ['./', './index.html', './styles.css', './app.js', './motion.js', './player.js', './fig3d.js', './art/bjj.jpg', './art/girl-bjj.jpg', './art/food.jpg', './art/girl-food.jpg', './art/kettlebell.jpg', './art/girl-kettlebell.jpg', './art/push.jpg', './art/girl-push.jpg', './art/rest.jpg', './art/girl-rest.jpg', './art/stretch.jpg', './art/girl-stretch.jpg', './art/stretch-bjj.jpg', './art/girl-stretch-bjj.jpg', './art/stretch-tkd.jpg', './art/girl-stretch-tkd.jpg', './art/supps.jpg', './art/girl-supps.jpg', './art/tkd.jpg', './art/girl-tkd.jpg', './art/water.jpg', './art/girl-water.jpg', './art/weigh.jpg', './art/girl-weigh.jpg', './models/pilot_b.glb', './models/pilot_a.glb', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './vendor/zxing-browser.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('ironsignal-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return; // food lookups always go to the network
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try { const res = await fetch(req); if (res.ok) c.put(req, res.clone()); return res; }
    catch (err) { return (await c.match('./index.html')) || Response.error(); }
  }));
});
