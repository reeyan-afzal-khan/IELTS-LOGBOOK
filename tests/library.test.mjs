import test from "node:test";
import assert from "node:assert/strict";
import { File, resolveObjectURL } from "node:buffer";
import { readFileSync, readdirSync } from "node:fs";

// Each test gets independent module caches, as if the app opened in a new tab.
async function browser(t, protocol = "https:", document) {
  const globals = {
    location: { protocol }, window: { showDirectoryPicker() {} }, document,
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

test("a missing test can be retried after the library is repaired", async t => {
  const api = await browser(t);
  const files = currentFiles();
  const missing = files.filter(item => !item.webkitRelativePath.includes("/test-1/"));
  await api.connectFolder({ handle: directory(missing, []) });
  await assert.rejects(api.loadTest("21", "test-1"), { status: 404 });
  missing.push(...files.filter(item => item.webkitRelativePath.includes("/test-1/")));
  assert.equal((await api.loadTest("21", "test-1")).reading.questionCount, 40);
});

test("opening index.html from disk loads the real script slots via relative paths", async t => {
  const removed = [];
  const document = {
    createElement(tag) {
      assert.equal(tag, "script");
      return Object.assign(new EventTarget(), { remove() { removed.push(this.src); } });
    },
    head: {
      append(script) {
        const url = new URL("../web/" + script.src, import.meta.url);
        import(url.href).then(() => script.dispatchEvent(new Event("load")),
          () => script.dispatchEvent(new Event("error")));
      },
    },
  };
  const api = await browser(t, "file:", document);
  assert.equal(api.MODE, "disk");
  const data = await api.loadTest("21", "test-1");
  assert.equal(data.reading.questionCount, 40);
  assert.equal(api.libraryUrl(data.listening.parts[0].audio.src), "../data/library/books/21/test-1/listening.webm");
  assert.equal(removed[0], "../data/library/index.js");
  assert.deepEqual(removed.slice(1).sort(), ["listening", "reading", "speaking", "writing"]
    .map(skill => `../data/library/books/21/test-1/${skill}.js`));
});
