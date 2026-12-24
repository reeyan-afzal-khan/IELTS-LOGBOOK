// The offline copy of IELTS Logbook on a static site such as GitHub Pages (js/main.js registers it in
// folder mode only). It keeps the app's own files in this browser, so later visits open at once,
// offline too, and the library's text, so a paper opens without waiting for the connection. Your
// library folder is never copied here: it is read from your computer.
//
// The build stamps BUILD with a hash of the published files and LIBRARY with a hash of each paper and
// figure. The app and the catalogue are replaced together when BUILD changes. A paper or figure stays
// until its own hash changes, so an update downloads only what is new. While the page is idle it asks
// for the library's text one download at a time (saveLibrary in js/main.js). Papers and figures opened
// before that are saved then. Audio stays online for streaming and range requests.
//
// Unstamped ("dev"), this is the project's own web/ folder, whose files change as you work on them. A
// copy kept here would never be replaced, so this version only clears what an earlier one kept.
const BUILD = "dev";
// { "<download>": { "<file in it>": "<hash>" } }. Figures without a download are listed under "".
const LIBRARY = {};
const PUBLISHED = BUILD !== "dev";
const APP = `ielts-logbook-${BUILD}`;
const PAPERS = "ielts-logbook-library";
const FILES = ["./", "./css/site.css", "./assets/icon.png", "./assets/study.svg", "./js/app.bundle.js", "./library/index.js"];

const page = new URL("./", self.location).href;
const app = new Set(FILES.map(path => new URL(path, page).href));
const paperUrl = path => new URL(`library/${path}`, page).href;
const hashes = new Map(Object.values(LIBRARY).flatMap(files => Object.entries(files)).map(([path, hash]) => [paperUrl(path), hash]));
/** Where a paper or figure is kept: its address and the hash of its current version. */
const paperKey = url => `${url}?${hashes.get(url)}`;

self.addEventListener("install", event => {
  if (!PUBLISHED) {
    self.skipWaiting();
    return;
  }
  event.waitUntil(caches.open(APP)
    // Checked with the site, as the browser's HTTP cache may still hold older files. What the page has
    // just downloaded isn't sent again.
    .then(cache => cache.addAll(FILES.map(path => new Request(path, { cache: "no-cache" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter(name => name.startsWith("ielts-logbook-") && !(PUBLISHED && [APP, PAPERS].includes(name)));
    await Promise.all(old.map(name => caches.delete(name)));
    if (PUBLISHED) {
      const papers = await caches.open(PAPERS);
      const current = new Set([...hashes.keys()].map(paperKey));
      await Promise.all((await papers.keys()).filter(({ url }) => !current.has(url)).map(({ url }) => papers.delete(url)));
    }
    await self.clients.claim();
    if (!PUBLISHED) await self.registration.unregister();
  })());
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (!PUBLISHED || request.method !== "GET") return;
  const url = new URL(request.url);
  url.search = "";
  url.hash = "";
  const address = request.mode === "navigate" && url.href === `${page}index.html` ? page : url.href;
  if (app.has(address)) event.respondWith(answer(event, APP, address));
  else if (hashes.has(address)) event.respondWith(answer(event, PAPERS, paperKey(address)));
});

/** The saved copy, or the site's, which is then saved without keeping the page waiting. */
async function answer(event, name, key) {
  const cache = await caches.open(name).catch(() => null);
  const saved = await cache?.match(key).catch(() => null);
  if (saved) return saved;
  const response = await fetch(event.request, { cache: "no-cache" });
  // Storage may be full or unavailable on this device. The page still has the online copy.
  if (cache && response.status === 200) event.waitUntil(save(cache, key, response.clone()).catch(() => {}));
  return response;
}

/**
 * Keep a file. One from the library must match the hash in its key: halfway through an update the site
 * can still send the previous version, which must not be kept as the new one. Returns whether it was kept.
 */
async function save(cache, key, response) {
  const hash = new URL(key).search.slice(1);
  if (hash && hash !== await hashOf(response.clone())) return false;
  await cache.put(key, response);
  return true;
}

/** The same hash as in tools/build_site.py. */
async function hashOf(response) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await response.arrayBuffer()));
  return [...digest].map(byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 10);
}

// The page asks for one download at a time, and learns whether there may be more to save.
self.addEventListener("message", event => {
  if (event.data !== "save-library") return;
  event.waitUntil(saveNext().catch(() => false).then(more => event.ports[0]?.postMessage(more)));
});

/** Save the first download with something that isn't here yet. */
async function saveNext() {
  if (!PUBLISHED || typeof DecompressionStream === "undefined") return false;
  const cache = await caches.open(PAPERS);
  const saved = new Set((await cache.keys()).map(({ url }) => url));
  for (const [download, files] of Object.entries(LIBRARY)) {
    const missing = Object.keys(files).filter(path => !saved.has(paperKey(paperUrl(path))));
    if (!download || !missing.length) continue;
    const response = await fetch(paperUrl(download), { cache: "no-store", priority: "low" });
    if (!response.ok) return false;
    const texts = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json();
    const kept = await Promise.all(missing.map(path => save(cache, paperKey(paperUrl(path)), new Response(texts[path], {
      headers: { "Content-Type": path.endsWith(".svg") ? "image/svg+xml" : "text/javascript; charset=utf-8" },
    }))));
    return kept.every(Boolean);
  }
  return false;
}
