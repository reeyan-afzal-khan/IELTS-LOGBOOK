import test from "node:test";
import assert from "node:assert/strict";

// This file runs in its own Node test process. No requests or real storage are used.
const queueKey = "ielts.offline-attempts.v1";
let scenario = 0;
async function setup() {
  const files = new Map();
  const storage = new Map();
  const requests = [];
  const state = { rejectWrites: false, loseReply: false, full: false };
  globalThis.location = { protocol: "http:" };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem(key, value) {
      if (state.full) throw new Error("Storage full");
      storage.set(key, value);
    },
  } });
  globalThis.performance.getEntriesByType = () => [{ serverTiming: [{ name: "ielts-logbook" }] }];
  globalThis.fetch = async (url, options = {}) => {
    const { method = "GET", body } = options;
    requests.push({ method, url });
    if (method === "GET") return Response.json([...files.values()]);
    if (state.rejectWrites) throw new Error("Offline");
    if (method === "DELETE") {
      files.delete(url.split("/").at(-1));
      return Response.json({ deleted: true });
    }
    const item = JSON.parse(body);
    if (!item.id || (method === "PUT" && url !== `/api/attempts/${item.id}`)) return Response.json({}, { status: 422 });
    item.savedAt = `version-${requests.length}`;
    files.set(item.id, item);
    if (state.loseReply) throw new Error("Response lost");
    return Response.json(item);
  };
  const api = await import(`../web/js/api.js?scenario=${++scenario}`);
  assert.equal(api.MODE, "server");
  return { api, files, requests, state, queue: () => JSON.parse(storage.get(queueKey) ?? "[]") };
}

test("a new offline submission keeps its review URL, including retries of legacy offline IDs", async () => {
  const { api, state, queue, files } = await setup();
  state.rejectWrites = true;
  const result = await api.saveAttempt({ kind: "test", skill: "reading", questions: [{ n: 1, value: "green" }] });
  assert.equal(result.offline, true);
  assert.equal(result.failed, false);
  const { id } = result.attempt;
  assert.match(id, /^[A-Za-z0-9][A-Za-z0-9_-]{5,95}$/);
  const legacy = { kind: "journal", id: "offline-123456-abcde" };
  localStorage.setItem(queueKey, JSON.stringify([...queue(), legacy]));
  state.rejectWrites = false;
  assert.equal((await api.getAttempt(id)).questions[0].value, "green");
  assert.equal((await api.getAttempt(legacy.id)).id, legacy.id);
  assert.equal(files.size, 2);
  assert.deepEqual(queue(), []);
});

test("server commit with a lost response is recognised without another write", async () => {
  const { api, files, state, requests, queue } = await setup();
  state.loseReply = true;
  const { attempt } = await api.saveAttempt({ kind: "test", skill: "writing", reflection: "practice" });
  state.loseReply = false;
  assert.ok(files.has(attempt.id));
  assert.equal((await api.getAttempt(attempt.id)).reflection, "practice");
  assert.deepEqual(requests.map(r => r.method), ["POST", "GET"]);
  assert.deepEqual(queue(), []);
});

test("retrying after storage and network failure upserts the same ID", async () => {
  const { api, files, state } = await setup();
  const attempt = { kind: "test", skill: "writing" };
  state.full = state.loseReply = true;
  assert.equal((await api.saveAttempt(attempt)).failed, true);
  const id = attempt.id;
  state.full = state.loseReply = false;
  assert.equal((await api.saveAttempt(attempt)).attempt.id, id);
  assert.equal(files.size, 1);
});

test("a pending edit stays visible and a newer online save retires the old queue entry", async () => {
  const { api, files, state, queue } = await setup();
  const { attempt } = await api.saveAttempt({ kind: "journal", reflection: "original" });
  state.rejectWrites = true;
  await api.saveAttempt({ ...attempt, reflection: "offline" });
  assert.equal((await api.getAttempt(attempt.id)).reflection, "offline");
  state.rejectWrites = false;
  await api.saveAttempt({ ...attempt, reflection: "latest" });
  assert.deepEqual(queue(), []);
  assert.equal((await api.getAttempt(attempt.id)).reflection, "latest");
  assert.equal(files.get(attempt.id).reflection, "latest");
});

test("background replay cannot overwrite a separately edited server file", async () => {
  const { api, files, state, queue } = await setup();
  const { attempt } = await api.saveAttempt({ kind: "journal" });
  state.rejectWrites = true;
  await api.saveAttempt({ ...attempt, reflection: "local" });
  state.rejectWrites = false;
  files.set(attempt.id, { ...attempt, savedAt: "newer", reflection: "server" });
  assert.equal((await api.getAttempt(attempt.id)).reflection, "local");
  assert.equal(files.get(attempt.id).reflection, "server");
  assert.equal(queue()[0].reflection, "local");
});

test("a slow retry cannot clear another queued attempt or overwrite a new save", async () => {
  const { api, files, queue } = await setup();
  const attempt = { kind: "journal", id: "offline-123456-abcde", reflection: "first" };
  const other = { kind: "journal", id: "offline-654321-fghij" };
  localStorage.setItem(queueKey, JSON.stringify([attempt]));
  const respond = globalThis.fetch;
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  let notify;
  const started = new Promise(resolve => { notify = resolve; });
  globalThis.fetch = async (url, options) => {
    if (options?.method === "PUT") {
      notify();
      await wait;
    }
    return respond(url, options);
  };
  const refreshing = api.listAttempts();
  await started;
  const saving = api.saveAttempt({ ...attempt, reflection: "last" });
  localStorage.setItem(queueKey, JSON.stringify([attempt, other]));
  release();
  await Promise.all([refreshing, saving]);
  assert.equal(files.get(attempt.id).reflection, "last");
  assert.deepEqual(queue(), [other]);
});
