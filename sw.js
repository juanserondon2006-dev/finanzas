/* Service worker: la app funciona sin conexión y se actualiza sola.
   Con internet pide siempre la versión más reciente (revalidando con el servidor);
   sin internet, o si la red tarda más de 3 s, usa la copia guardada. */
const CACHE = 'finanzas-v1.0.7';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const key = req.mode === 'navigate' ? 'index.html' : req;
  e.respondWith(caches.open(CACHE).then(async c => {
    const net = fetch(req.mode === 'navigate' ? new Request('index.html', {cache: 'no-cache'}) : new Request(req, {cache: 'no-cache'}))
      .then(r => { if (r.ok) c.put(key, r.clone()); return r; });
    const hit = await c.match(key, {ignoreSearch: true});
    if (!hit) return net;
    const late = new Promise(res => setTimeout(() => res(hit), 3000));
    return Promise.race([net.catch(() => hit), late]);
  }));
});
