/* Majestic Cars service worker — revision 8, build bumped in revision 12.
   Strategy: NETWORK-FIRST for everything (HTML above all) so a new deploy is
   picked up on the very next load; the cache is only an offline fallback.
   The cache name carries the build id, and activation deletes every older
   cache, so no device can be stranded on a stale build. Revision 12 also
   versioned the catalog.js URL (?v=<build>) and made the server send
   no-cache for app-shell files, so the HTTP cache can't resurrect stale
   data underneath the network-first fetch. */
const BUILD='v2026.12.23-12';
const C='majestic-cars-'+BUILD;
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/catalog.js?v=v2026.12.23-12','/manifest.json','/icon.svg','/logo.png'])).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
  if(u.pathname.startsWith('/api/'))return; // live auction data: network only
  e.respondWith(fetch(e.request).then(r=>{if(e.request.method==='GET'&&r.ok){const c=r.clone();caches.open(C).then(x=>x.put(e.request,c))}return r})
    .catch(()=>caches.match(e.request,{ignoreSearch:true})))});
