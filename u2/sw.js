// Flight Brief offline service worker
const SHELL = 'fb-shell-v29', DATA = 'fb-data';
const ASSETS = ['./', 'index.html', 'app.js', 'dash.html', 'lib/leaflet.js', 'manifest.json', 'icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(ASSETS.map(a => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('fb-shell') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));
const base = () => new URL(self.registration.scope).pathname;
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  let p = u.pathname.slice(base().length);           // path inside the site
  const m = p.match(/^f\/([^/]+)\/(.*)$/);
  if (m) {                                              // dashboard of one flight
    const [, id, rest] = m;
    let key;
    if (rest === '' || rest === 'index.html') key = 'dash.html';
    else if (rest.startsWith('t/')) key = 'c/' + rest; // tiles shared by all flights
    else if (rest.startsWith('lib/')) key = rest;
    else key = 'c/f/' + id + '/' + rest;
    e.respondWith((async () => {
      if (key === 'dash.html') {   // online: always the newest dashboard code; offline: cached copy
        const url = new URL(key, self.registration.scope).href;
        try {
          const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
          const n = await fetch(url + '?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal }); clearTimeout(tm);
          if (n.ok) { (await caches.open(SHELL)).put(url, n.clone()); return n; }
        } catch (_) {}
      }
      const r = key === 'dash.html' || key.startsWith('lib/') ? await caches.match(new URL(key, self.registration.scope)) : await (await caches.open(DATA)).match(new URL(key, self.registration.scope).href);
      return r || new Response('offline: not saved', { status: 404 });
    })());
    return;
  }
  // app shell: network first (so updates arrive), cache fallback offline
  e.respondWith(fetch(e.request, { cache: 'no-store' }).then(r => { if (r.ok && ASSETS.some(a => p === a || (a === './' && p === ''))) caches.open(SHELL).then(c => c.put(e.request, r.clone())); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
