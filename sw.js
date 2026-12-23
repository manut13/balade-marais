// Garde l'application et les fonds de carte déjà vus pour un usage sans réseau.
const APPLI = 'appli-v3', FONDS = 'fonds', MAX_FONDS = 1500;
const FICHIERS = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'icone-192.png', 'icone-512.png', 'leaflet/leaflet.css', 'leaflet/leaflet.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APPLI).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(k => Promise.all(k.filter(n => n.startsWith('appli-') && n !== APPLI).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});
async function fond(req) {
  const c = await caches.open(FONDS), vu = await c.match(req.url);
  const age = vu ? Date.now() - new Date(vu.headers.get('date') || 0) : Infinity;
  if (vu && age < 7 * 864e5) return vu;
  try {
    const r = await fetch(req.url, { mode: 'cors' });
    if (r.ok) {
      await c.put(req.url, r.clone());
      const k = await c.keys();
      if (k.length > MAX_FONDS) await Promise.all(k.slice(0, 100).map(x => c.delete(x)));
    }
    return r;
  } catch { return vu || Response.error(); }
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.hostname === 'tile.openstreetmap.org') return e.respondWith(fond(e.request));
  if (u.origin !== location.origin) return;
  // Réseau d'abord, pour recevoir les nouvelles versions ; sinon copie locale
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copie = r.clone(); e.waitUntil(caches.open(APPLI).then(c => c.put(e.request, copie))); }
    return r;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()));
});
