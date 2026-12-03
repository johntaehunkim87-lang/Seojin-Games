// 오프라인용 캐시. 파일을 바꾸면 VERSION을 올린다.
const VERSION = 'chess-v11';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'pieces.js', 'vendor/chess.js', 'vendor/peerjs.min.js', 'online.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 인터넷이 되면 새 파일을 받고, 안 되면 저장해 둔 파일을 쓴다
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== location.origin) return;   // 온라인 대국 서버 등 다른 곳은 건드리지 않는다
  e.respondWith(
    // 브라우저 HTTP 캐시를 건너뛰고 항상 서버에 새 파일이 있는지 확인한다
    fetch(e.request.url, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
