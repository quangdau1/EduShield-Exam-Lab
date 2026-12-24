const CACHE_NAME = "es-precheck-v3.0.0";
const CORE_URLS = [
  "./",
  "./index.html",
  "./precheck-app.js",
  "./manifest.webmanifest",
  "./core/rule-packs.json",
  "./core/schema-v2.js",
  "./core/espkg-exporter.js",
  "./vendor/docx-parser.js",
  "./vendor/exam-normalizer.js",
  "./vendor/img-compress.js",
  "./vendor/mathtype-converter.js",
  "./vendor/safe-math-renderer.js",
  "./vendor/qbank-dedup.js"
];

self.addEventListener("install", ev => {
  ev.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(CORE_URLS).catch(() => {})));
  self.skipWaiting();
});

self.addEventListener("activate", ev => {
  ev.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", ev => {
  if (ev.request.method !== "GET") return;
  const url = new URL(ev.request.url);
  // CDN (KaTeX, JSZip): Cache-first voi cap nhat nen
  if (url.origin !== self.location.origin) {
    ev.respondWith(
      caches.match(ev.request).then(hit => hit || fetch(ev.request).then(resp => {
        if (resp && resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(c => c.put(ev.request, clone));
        }
        return resp;
      }))
    );
    return;
  }
  // Tai nguyen noi bo: Network-first (co mang lay ban moi nhat, mat mang lay tu cache)
  ev.respondWith(
    fetch(ev.request).then(resp => {
      if (resp && resp.ok) {
        const clone = resp.clone();
        caches.open(CACHE_NAME).then(c => c.put(ev.request, clone));
      }
      return resp;
    }).catch(() => caches.match(ev.request))
  );
});