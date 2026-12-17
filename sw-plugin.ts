import type { Plugin } from 'vite'

/** Genera /sw.js con la lista de archivos de la app para que abra sin Internet */
export default function swGasbol(): Plugin {
  return {
    name: 'gasbol-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const archivos = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'sw.js').map((f) => '/' + f)
      const version = Date.now().toString(36)
      const codigo = `/* GasBol · funcionamiento sin Internet (generado al compilar) */
const VERSION = 'gasbol-${version}';
const ARCHIVOS = ${JSON.stringify(['/', '/index.html', '/manifest.webmanifest', '/icono.svg', '/config.js', ...archivos])};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(ARCHIVOS.map((a) => c.add(a).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('gasbol-') && k !== VERSION && k !== 'gasbol-imagenes').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Pantallas de la app: primero Internet, si no hay, la copia guardada
  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(VERSION).then((x) => x.put('/index.html', c)); return r; })
      .catch(() => caches.match('/index.html', { ignoreSearch: true }).then((r) => r || caches.match('/'))));
    return;
  }
  // La conexión (config.js): primero Internet (por si se cambió), si no hay, la copia guardada
  if (url.origin === self.location.origin && url.pathname === '/config.js') {
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(VERSION).then((x) => x.put('/config.js', c)); return r; })
      .catch(() => caches.match('/config.js')));
    return;
  }
  // Archivos de la app (código, estilos, iconos): de la copia guardada
  if (url.origin === self.location.origin) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req).then((res) => {
      if (res.ok && url.pathname.startsWith('/assets/')) { const c = res.clone(); caches.open(VERSION).then((x) => x.put(req, c)); }
      return res;
    })));
    return;
  }
  // Logos e imágenes públicas guardadas en Supabase: se usan las guardadas y se actualizan
  if (url.pathname.includes('/storage/v1/object/public/')) {
    e.respondWith(caches.open('gasbol-imagenes').then((c) => c.match(req).then((guardada) => {
      const red = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => guardada);
      return guardada || red;
    })));
  }
  // Datos (Supabase): los maneja la app con su propia copia cifrada
});
// Al volver la conexión en segundo plano (si el navegador lo permite) se avisa a la app
self.addEventListener('sync', (e) => {
  if (e.tag === 'gasbol-sync') e.waitUntil(self.clients.matchAll().then((cs) => cs.forEach((c) => c.postMessage('gasbol-sincronizar'))));
});
self.addEventListener('message', (e) => { if (e.data === 'saltar-espera') self.skipWaiting(); });
`
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: codigo })
    },
  }
}
