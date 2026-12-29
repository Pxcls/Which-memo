// 앱 화면 파일만 폰에 저장해 두어 인터넷 없이도 열리게 합니다. 메모 내용은 다루지 않습니다.
// 앱 파일을 고쳐서 다시 올릴 때는 아래 숫자를 하나 올려주세요.
const CACHE = 'which-memo-v5';
const FILES = ['./', './index.html', './style.css', './app.js', './manifest.webmanifest', './galmuri11.woff2', './galmuri11-bold.woff2', './galmuri11-supplement.woff2', './icon-180.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('which-memo-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE)
    .then(c => c.match(e.request, { ignoreSearch: true }))
    .then(hit => hit || fetch(e.request)));
});
