// VERSION ve FILES satırlarını araclar/telefon_surum.mjs yazar; elle değiştirme.
const VERSION = "bd7efe236a05";
const FILES = ["data.json","icons/apple-180.png","icons/icon-192.png","icons/icon-512.png","icons/maskable-512.png","index.html","js/app.js","js/coupon.js","js/iddaa.js","js/net.js","js/pack.js","js/prizes.js","js/store.js","js/summary.js","js/teams.js","js/words.js","js/worker.js","manifest.webmanifest","style.css"];
const CACHE = `toto-kupon-${VERSION}`;

self.addEventListener("install", (event) => {
  // Bütün dosyalar aynı sürümden gelsin diye hepsi baştan indirilir
  const fresh = ["./", ...FILES].map((file) => new Request(file, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith("toto-kupon-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "güncelle") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  // iddaa.com istekleri hiç tutulmaz, her zaman internetten gelir
  if (event.request.method !== "GET" || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(
    caches.open(CACHE)
      .then((cache) => cache.match(event.request, { ignoreSearch: true }))
      .then((hit) => hit ?? fetch(event.request)),
  );
});
