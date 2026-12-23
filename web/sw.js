// The offline copy of IELTS Logbook on a static site such as GitHub Pages (js/main.js registers it in
// folder mode only). It keeps the app's own files in this browser, so later visits open at once,
// offline too. Your library folder is never copied here: it is read from your computer.
//
// The build stamps BUILD with a hash of the published files. Install just the app and the catalogue.
// Save papers and figures as they are opened. Audio stays online for streaming and range requests.
//
// Unstamped ("dev"), this is the project's own web/ folder, whose files change as you work on them. A
// copy kept here would never be replaced, so this version only clears what an earlier one kept.
const BUILD = "dev";
const LIBRARY = [];
const CACHE = `ielts-logbook-${BUILD}`;
const PUBLISHED = BUILD !== "dev";
const FILES = ["./", "./css/app.css", "./css/dashboard.css", "./css/practice.css", "./css/study.css", "./css/exam.css", "./assets/icon.png", "./assets/study.svg", "./js/app.bundle.js", "./library/index.js"];

const page = new URL("./", self.location).href;
const kept = new Set([...FILES, ...LIBRARY].map(path => new URL(path, self.location).href));

self.addEventListener("install", event => {
  if (!PUBLISHED) {
    self.skipWaiting();
    return;
  }
  event.waitUntil(caches.open(CACHE)
    // Straight from the site, never the browser's HTTP cache, which may still hold older files.
    .then(cache => cache.addAll(FILES.map(path => new Request(path, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names
      .filter(name => name.startsWith("ielts-logbook-") && (name !== CACHE || !PUBLISHED))
      .map(name => caches.delete(name))))
    .then(() => self.clients.claim())
    .then(() => PUBLISHED || self.registration.unregister()));
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (!PUBLISHED || request.method !== "GET") return;
  const url = new URL(request.url);
  url.search = "";
  url.hash = "";
  const key = request.mode === "navigate" && url.href === `${page}index.html` ? page : url.href;
  if (!kept.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE).catch(() => null);
    const saved = await cache?.match(key).catch(() => null);
    if (saved) return saved;
    const response = await fetch(request, { cache: "no-cache" });
    if (cache && response.status === 200) {
      // Storage may be full or unavailable on this device. Still serve the online copy.
      await cache.put(key, response.clone()).catch(() => {});
    }
    return response;
  })());
});
