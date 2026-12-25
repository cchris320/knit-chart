// 有網路就拿最新版並更新快取，沒網路才用快取，避免使用者卡在舊版。
const CACHE = 'knit-chart-v4';
const FILES = ['./', 'index.html', 'styles.css', 'chart-core.js', 'project-core.js', 'photo-core.js', 'voice.js', 'app.js', 'extras.js', 'icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
    event.waitUntil(caches.keys()
        .then(keys => Promise.all(keys.filter(k => k.startsWith('knit-chart-') && k !== CACHE).map(k => caches.delete(k))))
        .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
    event.respondWith(fetch(event.request, { cache: 'no-cache' }).then(response => {
        if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
    }).catch(() => caches.match(event.request, { ignoreSearch: true })));
});
