import test from "node:test";
import assert from "node:assert/strict";
import { File, resolveObjectURL } from "node:buffer";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { runInNewContext, runInThisContext } from "node:vm";

// Each test gets independent module caches, as if the app opened in a new tab. Unless a test serves
// something, every request is a 404, as on a static copy of the app without tests of its own. A test
// gives the page's whole address, or just its protocol when the rest doesn't matter.
async function browser(t, address = "https:", document, fetch = async () => new Response("", { status: 404 })) {
  const globals = {
    location: URL.canParse(address) ? new URL(address) : { protocol: address },
    window: { showDirectoryPicker() {} }, document, fetch,
    indexedDB: undefined, localStorage: { getItem: () => null },
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  return import(`../web/js/api.js?test=${encodeURIComponent(t.name)}`);
}

function file(path, content) {
  const item = new File([content], path.split("/").at(-1));
  return Object.assign(item, { webkitRelativePath: path });
}

// Read a real generated test. Stand in for its recording and images with
// small blobs named after the actual files so missing references still fail.
function currentFiles() {
  const root = new URL("../data/library/", import.meta.url);
  const folder = "books/21/test-1";
  const paths = ["index.js"];
  for (const prefix of [folder, folder + "/figures"]) {
    for (const entry of readdirSync(new URL(prefix, root), { withFileTypes: true })) {
      if (entry.isFile()) paths.push(`${prefix}/${entry.name}`);
    }
  }
  return paths.map(path => file("project/data/library/" + path,
    path.endsWith(".js") ? readFileSync(new URL(path, root)) : path));
}

function directory(files, reads, prefix = "project/") {
  return {
    name: prefix.split("/").at(-2),
    async getDirectoryHandle(name) {
      const child = prefix + name + "/";
      if (!files.some(item => item.webkitRelativePath.startsWith(child))) throw new Error("Missing directory");
      return directory(files, reads, child);
    },
    async getFileHandle(name) {
      const item = files.find(item => item.webkitRelativePath === prefix + name);
      if (!item) throw new Error("Missing file");
      return { async getFile() { reads.push(item.webkitRelativePath); return item; } };
    },
  };
}

test("folder handles read the index first, then the requested skills, figures and audio", async t => {
  const api = await browser(t);
  assert.equal(api.MODE, "folder");
  assert.equal(await api.libraryReady(), false);
  assert.equal(await api.siteHasTests(), false);
  assert.equal(await api.reconnectFolder(), false);
  await assert.rejects(api.loadIndex(), { status: "no-library" });

  const reads = [];
  const handle = directory(currentFiles(), reads);
  assert.equal(await api.connectFolder({ handle }), "library");
  assert.deepEqual(reads, []);
  const index = await api.loadIndex();
  assert.equal(index.schema, 4);
  assert.equal((await api.findTest("12", "test-5")).summary.folder, "books/12/test-5");
  assert.deepEqual(reads, ["project/data/library/index.js"]);

  const data = await api.loadTest("21", "test-1");
  assert.equal(data.listening.parts.length, 4);
  assert.equal(data.reading.passages.length, 3);
  assert.equal(data.writing.tasks.length, 2);
  assert.equal(data.speaking.parts.length, 3);
  const chart = data.writing.tasks[0].html.match(/<img[^>]+src="([^"]+)"/)[1];
  const figures = [...JSON.stringify(data.reading).matchAll(/books\/[\w./-]+\.webp/g)].map(match => match[0]);
  assert.equal(data.listening.transcript.length, 4);
  for (const path of [data.listening.parts[0].audio.src, chart, ...figures]) {
    const url = api.libraryUrl(path);
    assert.equal(api.libraryUrl(path), url);
    assert.equal(await resolveObjectURL(url).text(), path);
    t.after(() => URL.revokeObjectURL(url));
  }
  const before = reads.length;
  assert.equal(await api.loadTest("21", "test-1"), data);
  assert.equal(reads.length, before);
  assert.ok(reads.slice(1).every(path => path.includes("/books/21/test-1/")));
});

// Legacy layouts exist only as in-memory fixtures.
function script(slot, data) {
  return `(window.IELTS_LIBRARY = window.IELTS_LIBRARY || { tests: {} }).${slot} = ${JSON.stringify(data)};`;
}

test("folder input switches from schema 4 to schema 3 and releases old media URLs", async t => {
  const api = await browser(t);
  await assert.rejects(api.connectFolder({ files: [file("wrong/index.js", "")] }), /library/);
  const files = [file("project/tools/index.js", ""), ...currentFiles()];
  await api.connectFolder({ files });
  const old = await api.loadTest("21", "test-1");
  const url = api.libraryUrl(old.listening.parts[0].audio.src);
  assert.ok(resolveObjectURL(url));

  const academic = { id: "test-1", title: "Original", track: "academic", reading: {} };
  const index = { schema: 3, books: [
    { id: "21", title: "Book 21", tests: [academic, { id: "general", track: "general" }] },
    { id: "10u", tests: [academic] },
  ] };
  await api.connectFolder({ files: [
    file("legacy/index.js", script("index", index)),
    file("legacy/2.reading/21/test-1.js", script('tests["2.reading/21/test-1"]', { schema: 3, passages: [] })),
  ] });
  assert.equal(api.libraryFolder(), "legacy");
  assert.equal(resolveObjectURL(url), undefined);
  assert.equal(api.libraryUrl(old.listening.parts[0].audio.src), "");
  const result = await api.loadTest("21", "test-1");
  assert.equal(result.title, "Original");
  assert.deepEqual(result.reading, { passages: [] });
  assert.equal(result.listening, undefined);
  await assert.rejects(api.loadTest("21", "general"), { status: 404 });
  await assert.rejects(api.loadTest("10u", "test-1"), { status: 404 });
});

// In CI, read the actual Pages output. Local unit tests can use the generated library directly.
const output = process.env.IELTS_SITE;
test("Pages serves every test, recording, figure and Writing sample without a folder", async t => {
  const root = output ? resolve(output, "library") : resolve("data/library");
  const requests = [];
  const api = await browser(t, "https://example.github.io/IELTS-LOGBOOK/", undefined, async url => {
    requests.push(url);
    assert.ok(url.startsWith("./library/"), url);
    return new Response(readFileSync(join(root, url.slice("./library/".length))));
  });
  // A returning desktop user may still have the old folder and index in IndexedDB.
  let opened = false;
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {
    open() { opened = true; throw Error("Should not need a local library"); },
  } });
  assert.equal(await api.reconnectFolder(), false);
  const index = await api.loadIndex();
  assert.equal(opened, false);
  assert.equal(api.librarySource(), "site");
  assert.equal(api.canAddFolder(), false);
  assert.deepEqual(requests, ["./library/index.js"]);
  assert.equal(index.books.length, 22);
  assert.equal(index.books.flatMap(book => book.tests).length, 136);
  assert.equal(index.books.find(book => book.id === "originals").tests.length, 52);

  const recordings = new Set();
  const examiners = new Set();
  function checkMedia(data) {
    for (const [path] of JSON.stringify(data).matchAll(/(?:books|samples)\/[\w/-]+\.(?:webm|webp|svg|m4a)/g)) {
      assert.equal(api.libraryUrl(path), "./library/" + path);
      assert.ok(statSync(join(root, path)).size, path);
      if (path.endsWith(".webm")) recordings.add(path);
      if (path.endsWith(".m4a")) examiners.add(path);
    }
  }
  for (const book of index.books) {
    for (const summary of book.tests) {
      const data = await api.loadTest(book.id, summary.id);
      for (const skill of ["listening", "reading", "writing", "speaking"]) assert.ok(data[skill], summary.folder + "/" + skill);
      checkMedia(data);
    }
  }
  assert.equal(recordings.size, 136);
  assert.equal(examiners.size, 52);
  const samples = await api.loadSamples();
  assert.equal(samples.task1.length, 54);
  assert.equal(samples.task2.length, 124);
  checkMedia(samples);
  assert.equal(requests.length, 1 + 136 * 4 + 1);
});

// Run the built site's sw.js against its own files. The caches are Maps, which a later version can take over.
function offlineCopy(caches = new Map(), version = text => text) {
  const base = "https://example.github.io/IELTS-LOGBOOK/";
  const handlers = {}, downloads = [];
  const fetch = async request => {
    const path = (request.url ?? request).slice(base.length);
    downloads.push(path);
    return new Response(readFileSync(join(output, path || "index.html")));
  };
  const open = async name => {
    if (!caches.has(name)) caches.set(name, new Map());
    const saved = caches.get(name);
    return {
      addAll: requests => Promise.all(requests.map(async request => saved.set(request.url, await fetch(request)))),
      match: async key => saved.get(key)?.clone(),
      put: async (key, response) => { saved.set(key, response); },
      keys: async () => [...saved.keys()].map(url => ({ url })),
      delete: async key => saved.delete(key),
    };
  };
  runInNewContext(version(readFileSync(join(output, "sw.js"), "utf8")), {
    self: { location: base + "sw.js", addEventListener(name, run) { handlers[name] = run; }, skipWaiting() {}, clients: { claim() {} } },
    caches: { open, keys: async () => [...caches.keys()], delete: async name => caches.delete(name) },
    Request: class { constructor(path) { this.url = new URL(path, base).href; } },
    URL, Response, DecompressionStream, crypto, fetch,
  });
  // Resolves once the worker has also finished what it does after answering.
  async function send(type, event = {}) {
    const work = [];
    let answer;
    handlers[type]({ ...event, waitUntil(promise) { work.push(promise); }, respondWith(promise) { answer = promise; } });
    const response = await answer;
    for (const promise of work) await promise;
    return response;
  }
  return {
    downloads, install: () => send("install"), activate: () => send("activate"),
    get: path => send("fetch", { request: new Request(base + path) }),
    async saveLibrary() {
      let more;
      do await send("message", { data: "save-library", ports: [{ postMessage(reply) { more = reply; } }] }); while (more);
    },
    saved: () => new Map([...caches.get("ielts-logbook-library") ?? []].map(([key, response]) => [key.slice(base.length).split("?")[0], response])),
  };
}

test("Pages installs just the app and index, then caches requested papers but never audio", { skip: !output }, async () => {
  const copy = offlineCopy();
  await copy.install();
  assert.deepEqual(copy.downloads.splice(0), ["", "css/site.css", "assets/icon.png", "assets/study.svg", "js/app.bundle.js", "library/index.js"]);
  const papers = ["library/books/21/test-1/reading.js", "library/samples/writing.js", "library/samples/task-1/01.svg"];
  for (const path of [...papers, ...papers]) {
    assert.equal(await (await copy.get(path)).text(), readFileSync(join(output, path), "utf8"));
  }
  assert.deepEqual(copy.downloads, papers);
  assert.equal(await copy.get("library/books/21/test-1/listening.webm"), undefined);
  assert.equal(await copy.get("library/books/originals/test-52/examiner.m4a"), undefined);
});

test("the library's text is saved in a few downloads, and an update replaces only what changed", { skip: !output }, async () => {
  const caches = new Map([["ielts-logbook-older", new Map()], ["another-site", new Map()]]);
  const copy = offlineCopy(caches);
  await copy.activate();
  await copy.saveLibrary();
  const texts = readdirSync(join(output, "library"), { recursive: true }).map(path => `library/${path.replaceAll("\\", "/")}`)
    .filter(path => /\.(js|svg)$/.test(path) && path !== "library/index.js");
  assert.equal(texts.length, 136 * 4 + 1 + 54);
  assert.deepEqual([...copy.saved().keys()].sort(), texts.sort());
  for (const [path, response] of copy.saved()) assert.equal(await response.clone().text(), readFileSync(join(output, path), "utf8"), path);
  assert.ok(copy.downloads.length < 40 && copy.downloads.every(path => /^library\/offline\/[\w-]+\.gz$/.test(path)));
  copy.downloads.length = 0;
  await copy.saveLibrary();
  assert.deepEqual(copy.downloads, []);

  // The next version changes one paper, which the site doesn't send yet: show the old one, but don't keep it.
  const changed = "library/books/21/test-1/reading.js";
  const next = offlineCopy(caches, text => text.replace(/("books\/21\/test-1\/reading\.js":)"\w{10}"/, '$1"0123456789"'));
  await next.activate();
  assert.deepEqual([...caches.keys()].sort(), ["another-site", "ielts-logbook-library"]);
  assert.equal(next.saved().size, texts.length - 1);
  await next.saveLibrary();
  assert.equal(await (await next.get(changed)).text(), readFileSync(join(output, changed), "utf8"));
  assert.deepEqual(next.downloads, ["library/offline/21.gz", changed]);
  assert.ok(!next.saved().has(changed));
});

// A limited static copy can still be supplemented with a local folder.
function site(requests) {
  const root = new URL("../data/library/", import.meta.url);
  const text = readFileSync(new URL("index.js", root), "utf8");
  const index = JSON.parse(text.slice(text.indexOf(" = ", text.indexOf("})")) + 3, text.lastIndexOf(";")));
  index.books = index.books.filter(book => book.id === "originals");
  delete index.samples;
  return async url => {
    requests.push(url);
    if (url === "./library/index.js") return new Response(script("index", index));
    const path = url.match(/^\.\/library\/(books\/originals\/.+)$/)?.[1];
    return path ? new Response(readFileSync(new URL(path, root))) : new Response("", { status: 404 });
  };
}

test("a site with tests of its own opens them without a folder and asks for yours for the rest", async t => {
  const requests = [];
  const api = await browser(t, "https:", undefined, site(requests));
  assert.equal(api.MODE, "folder");
  assert.equal(await api.libraryReady(), true);
  assert.equal(await api.siteHasTests(), true);
  assert.equal(api.librarySource(), "site");
  assert.deepEqual((await api.loadIndex()).books.map(book => book.id), ["originals"]);

  const data = await api.loadTest("originals", "test-1");
  assert.equal(data.listening.parts.length, 4);
  assert.equal(data.reading.questionCount, 40);
  assert.equal(data.writing.tasks.length, 2);
  assert.equal(data.speaking.parts.length, 3);
  assert.equal(api.libraryUrl(data.listening.parts[0].audio.src), "./library/books/originals/test-1/listening.webm");
  await assert.rejects(api.loadSamples(), { status: "no-library" });
  // Only published files are ever asked for.
  assert.ok(requests.every(url => url === "./library/index.js" || url.startsWith("./library/books/originals/")), requests.join());

  await api.connectFolder({ handle: directory(currentFiles(), []) });
  assert.equal(api.librarySource(), "folder");
  assert.equal((await api.loadIndex()).books.length, 22);
  assert.match(api.libraryUrl((await api.loadTest("21", "test-1")).listening.parts[0].audio.src), /^blob:/);
});

test("only a computer is asked for your library folder", async t => {
  const agent = system => `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36`;
  for (const [device, system, touch, asked] of [
    ["a Windows computer", "Windows NT 10.0; Win64; x64", false, true],
    ["a Windows tablet", "Windows NT 10.0; Win64; x64", true, true],
    ["a Mac", "Macintosh; Intel Mac OS X 10_15_7", false, true],
    ["an iPad, which claims to be a Mac", "Macintosh; Intel Mac OS X 10_15_7", true, false],
    ["an iPhone", "iPhone; CPU iPhone OS 18_7 like Mac OS X", true, false],
    ["an Android phone", "Linux; Android 10; K", true, false],
    ["an Android tablet with a mouse", "Linux; Android 10; K", false, false],
    ["an Android tablet in desktop mode", "X11; Linux x86_64", true, false],
  ]) await t.test(device, async t => {
    const api = await browser(t, "https:", undefined, site([]));
    window.matchMedia = query => ({ matches: query === "(pointer: coarse)" && touch });
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: { userAgent: agent(system) }, configurable: true });
    t.after(() => Object.defineProperty(globalThis, "navigator", original));
    await api.loadIndex();
    assert.equal(api.canAddFolder(), asked);
    // Once a folder is open there is nothing left to add.
    await api.connectFolder({ handle: directory(currentFiles(), []) });
    assert.equal(api.canAddFolder(), false);
  });
});

test("a dropped connection is not mistaken for a site without tests", async t => {
  let offline = true;
  const serve = site([]);
  const api = await browser(t, "https:", undefined, async url => {
    if (offline) throw new TypeError("Failed to fetch");
    return serve(url);
  });
  // Ready, so the app goes on to say what went wrong and offers to try again.
  assert.equal(await api.libraryReady(), true);
  await assert.rejects(api.loadIndex(), TypeError);
  offline = false;
  assert.equal((await api.loadTest("originals", "test-2")).reading.questionCount, 40);
});

test("a missing test can be retried after the library is repaired", async t => {
  const api = await browser(t);
  const files = currentFiles();
  const missing = files.filter(item => !item.webkitRelativePath.includes("/test-1/"));
  await api.connectFolder({ handle: directory(missing, []) });
  await assert.rejects(api.loadTest("21", "test-1"), { status: 404 });
  missing.push(...files.filter(item => item.webkitRelativePath.includes("/test-1/")));
  assert.equal((await api.loadTest("21", "test-1")).reading.questionCount, 40);
});

test("a web server on this computer uses the library beside web/, and a public copy never does", async t => {
  for (const [address, mode] of [
    ["http://127.0.0.1:5500/web/index.html", "disk"],
    ["http://localhost:8000/IELTS-LOGBOOK/web/", "disk"],
    ["http://[::1]:8000/web/", "disk"],
    // The built site or web/ alone, previewed here: there is no library beside either.
    ["http://127.0.0.1:5182/", "folder"],
    ["https://example.github.io/IELTS-LOGBOOK/", "folder"],
    ["https://example.github.io/IELTS-LOGBOOK/web/", "folder"],
    ["http://localhost.example.com/web/index.html", "folder"],
  ]) await t.test(address, async t => assert.equal((await browser(t, address)).MODE, mode));
});

const beside = { "opening index.html from disk": "file:", "a local web server": "http://127.0.0.1:5500/web/index.html" };
for (const [how, address] of Object.entries(beside)) test(`${how} loads the real script slots via relative paths`, async t => {
  const removed = [];
  const document = {
    createElement(tag) {
      assert.equal(tag, "script");
      return Object.assign(new EventTarget(), { remove() { removed.push(this.src); } });
    },
    head: {
      append(script) {
        queueMicrotask(() => {
          let result = "load";
          try {
            runInThisContext(readFileSync(new URL("../web/" + script.src, import.meta.url), "utf8"));
          } catch {
            result = "error";
          }
          script.dispatchEvent(new Event(result));
        });
      },
    },
  };
  const api = await browser(t, address, document);
  assert.equal(api.MODE, "disk");
  const data = await api.loadTest("21", "test-1");
  assert.equal(data.reading.questionCount, 40);
  assert.equal(api.libraryUrl(data.listening.parts[0].audio.src), "../data/library/books/21/test-1/listening.webm");
  assert.equal(removed[0], "../data/library/index.js");
  assert.deepEqual(removed.slice(1).sort(), ["listening", "reading", "speaking", "writing"]
    .map(skill => `../data/library/books/21/test-1/${skill}.js`));
  const original = await api.loadTest("originals", "test-2");
  assert.equal(original.book, "originals");
  assert.equal(original.listening.questionCount, 40);
  assert.equal(api.libraryUrl(original.listening.parts[0].audio.src), "../data/library/books/originals/test-2/listening.webm");
});

test("a chosen library folder loads both versions of every Task 1 study figure", async t => {
  const api = await browser(t);
  const root = new URL("../data/library/", import.meta.url);
  const paths = ["index.js", "samples/writing.js", ...readdirSync(new URL("samples/task-1/", root))
    .map(name => "samples/task-1/" + name)];
  const files = paths.map(path => file("project/data/library/" + path, readFileSync(new URL(path, root))));
  await api.connectFolder({ handle: directory(files, []) });
  const { task1 } = await api.loadSamples();
  assert.ok(task1.length >= 54);
  for (const { figure } of task1) {
    assert.ok(figure.w > 0 && figure.h > 0);
    assert.match(figure.src, /\.svg$/);
    assert.match(figure.original.src, /\.webp$/);
    const svg = await resolveObjectURL(api.libraryUrl(figure.src)).text();
    assert.match(svg, /^<svg /);
    assert.doesNotMatch(svg, /NaN|Infinity|<script|<foreignObject/);
    assert.ok(resolveObjectURL(api.libraryUrl(figure.original.src)).size);
  }
});

test("transcript replay seeks from the part offset on first and subsequent clicks", async t => {
  class Element extends EventTarget {
    children = [];
    style = {};
    constructor(tag) { super(); this.tag = tag; }
    setAttribute(key, value) { this[key] = value; }
    append(child) { this.children.push(child); }
    cloneNode() { return Object.assign(new Element(this.tag), this, { children: [...this.children] }); }
    find(tag) { return this.tag === tag ? this : this.children.map(child => child.find(tag)).find(Boolean); }
  }
  const original = globalThis.Node;
  globalThis.Node = Element;
  t.after(() => { if (original) globalThis.Node = original; else delete globalThis.Node; });
  await browser(t, "file:", {
    createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag),
    createTextNode: text => Object.assign(new Element("#text"), { textContent: text }), querySelectorAll: () => [],
  });
  const { partPlayer, transcriptText } = await import("../web/js/views/material.js");
  const player = partPlayer({ src: "listening.webm", start: 310, duration: 180 });
  let plays = 0;
  player.readyState = 0;
  player.play = () => { plays++; player.dispatchEvent(new Event("play")); };
  const part = { source: "machine", lines: [{ text: "Welcome", start: 20.5 }] };
  const replay = transcriptText(part, {}, player, 310).find("button");
  replay.dispatchEvent(new Event("click"));
  player.readyState = 1;
  player.currentTime = 310;
  player.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(player.currentTime, 330.5);
  player.currentTime = 360;
  replay.dispatchEvent(new Event("click"));
  assert.equal(player.currentTime, 330.5);
  assert.equal(plays, 2);
});

test("the examiner prioritises natural English voices and honours the user's selection", async t => {
  await browser(t);
  const { SpeakingSession } = await import("../web/js/exam/speaking.js");
  const british = { name: "Standard", lang: "en-GB", voiceURI: "first" };
  const premium = { name: "Enhanced", lang: "en-US", voiceURI: "second" };
  window.speechSynthesis = { getVoices: () => [british, { name: "Neural", lang: "de-DE" }, premium] };
  const session = Object.create(SpeakingSession.prototype);
  assert.deepEqual(session.englishVoices(), [premium, british]);
  assert.equal(session.pickVoice(), premium);
  session.chosenVoice = british.voiceURI;
  assert.equal(session.pickVoice(), british);
});
