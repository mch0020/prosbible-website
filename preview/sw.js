// Serves the locked preview. Every file in f/ is encrypted; the key never leaves the visitor's browser.
const BASE = new URL('./', self.location).pathname;
let state = null; // {enc, files}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

function idb(mode, fn) {
  return new Promise((ok, no) => {
    const r = indexedDB.open('pros-preview', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('k');
    r.onerror = () => no(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction('k', mode), q = fn(t.objectStore('k'));
      t.oncomplete = () => { r.result.close(); ok(q.result); };
      t.onerror = () => no(t.error);
    };
  });
}
async function open(key, buf) {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
}
async function load() {
  const key = await idb('readonly', s => s.get('key'));
  if (!key) return null;
  const r = await fetch(BASE + 'manifest.bin', { cache: 'no-cache' });
  if (!r.ok) throw new Error('manifest ' + r.status);
  const buf = await r.arrayBuffer();
  try {
    return { key, files: JSON.parse(new TextDecoder().decode(await open(key, buf))) };
  } catch (e) { return null; } // wrong or changed key: show the lock page
}

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(BASE)) return;
  e.respondWith(serve(e.request, u));
});

async function serve(req, u) {
  let p = decodeURIComponent(u.pathname.slice(BASE.length));
  if (p === 'sw.js' || p === 'manifest.bin' || p.startsWith('f/')) return fetch(req);
  const nav = req.mode === 'navigate';
  if (nav || !state) {
    try { state = await load(); } catch (err) { if (!state) return fetch(BASE); }
  }
  if (!state) return nav ? fetch(BASE, { cache: 'no-cache' }) : new Response('Locked', { status: 403 });
  const to = u.searchParams.get('to');
  if (nav && p === '' && to && state.files[to]) return Response.redirect(BASE + to);
  if (p === '' || p.endsWith('/')) p += 'index.html';
  let f = state.files[p], status = 200;
  if (!f) { if (!nav) return new Response('', { status: 404 }); f = state.files['404.html']; status = 404; }
  const r = await fetch(BASE + 'f/' + f.n);
  if (!r.ok) return new Response('Preview is updating. Reload in a minute.', { status: 503 });
  return new Response(await open(state.key, await r.arrayBuffer()), {
    status, headers: { 'Content-Type': f.t, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
  });
}
