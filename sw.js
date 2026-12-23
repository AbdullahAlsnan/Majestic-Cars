/* Majestic Cars service worker — revision 8.
   Strategy: NETWORK-FIRST for everything (HTML above all) so a new deploy is
   picked up on the very next load; the cache is only an offline fallback.
   The cache name carries the build id, and activation deletes every older
   cache, so no device can be stranded on a stale build. */
const BUILD='v2026.12.23-11';
const C='majestic-cars-'+BUILD;
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/catalog.js','/manifest.json','/icon.svg','/logo.png'])).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
  if(u.pathname.startsWith('/api/'))return; // live auction data: network only
  e.respondWith(fetch(e.request).then(r=>{if(e.request.method==='GET'&&r.ok){const c=r.clone();caches.open(C).then(x=>x.put(e.request,c))}return r})
    .catch(()=>caches.match(e.request,{ignoreSearch:true})))});
