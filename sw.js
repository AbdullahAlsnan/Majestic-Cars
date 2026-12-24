/* Majestic Cars service worker — revision 8, build bumped in revision 12.
   Strategy: NETWORK-FIRST for everything (HTML above all) so a new deploy is
   picked up on the very next load; the cache is only an offline fallback.
   The cache name carries the build id, and activation deletes every older
   cache, so no device can be stranded on a stale build. Revision 12 also
   versioned the catalog.js URL (?v=<build>) and made the server send
   no-cache for app-shell files, so the HTTP cache can't resurrect stale
   data underneath the network-first fetch.
   Revision 15 (PWA): precache the install icons + a branded /offline.html.
   Navigations that were never cached fall back to /offline.html instead of
   the browser error page; pages/photos already viewed keep opening offline
   from the runtime cache. /api/ (live auction data + SSE) is never touched. */
const BUILD='v2026.12.23-22';
const C='majestic-cars-'+BUILD;
const PRECACHE=['/','/catalog.js?v=v2026.12.23-22','/manifest.json','/icon.svg','/logo.png','/icon-192.png','/icon-512.png','/icon-maskable-512.png','/apple-touch-icon.png','/offline.html',
 /* revision 20: hero photos (Patrol + Camry slides) + the first four spotlight
    card photos (/md/ variants, exactly what srCard requests) — repeat visits
    render the top of the showroom instantly, even before the network answers. */
 '/stock/patrol/01.jpg','/stock/camry/01.jpg','/stock/haval-h9-2027/md/01.jpg','/stock/patrol/md/01.jpg','/stock/baic-x55-2026/md/01.jpg','/stock/baic-u5-plus-2026/md/01.jpg'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(PRECACHE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
  if(u.pathname.startsWith('/api/'))return; // live auction data: network only
  if(e.request.method!=='GET')return;
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(C).then(x=>x.put(e.request,c))}return r})
    .catch(()=>caches.match(e.request,{ignoreSearch:true}).then(m=>m||(e.request.mode==='navigate'?caches.match('/offline.html'):undefined))))});
