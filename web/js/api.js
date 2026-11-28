// Loading the practice library and saving progress.
//
// Served by tools/serve.mjs, the app reads data/library over HTTP and saves progress as files in
// data/progress. Opened straight from disk (web/index.html at a file:// address) there is no
// server, and browsers refuse fetch() for local files. The library is then read through <script>
// tags from the .js copies tools/build_library.py writes next to each JSON file, and progress stays
// in this browser: attempts and settings in localStorage, Speaking recordings in IndexedDB.
import { readJson, writeJson } from "./util.js";

export const FROM_DISK = location.protocol === "file:";

const LIBRARY = FROM_DISK ? "../data/library/" : "/library/";
const OFFLINE_KEY = "ielts.offline-attempts.v1";
const LOCAL_ATTEMPTS = "ielts.attempts.v1";
const LOCAL_TRASH = "ielts.trash.v1";
const SETTINGS_KEY = "ielts.settings.v1";
const LEGACY_KEY = "ielts-logbook.entries.v1";
const LEGACY_DONE = "ielts-logbook.entries.migrated";

let indexPromise;
const tests = new Map();
let attemptsPromise;

export const libraryUrl = path => `${LIBRARY}${path}`;

/** What a delete does, for the confirmation dialogs. */
export const TRASH_NOTE = FROM_DISK
  ? "It leaves your logbook; a copy is kept in this browser's trash."
  : "It moves to data/progress/trash, so you can restore it by moving the file back.";

/** What to tell the user when a save didn't reach its usual place, or null when it did. */
export function saveWarning(result) {
  if (!result.offline) return null;
  return FROM_DISK
    ? result.error?.message ?? "This couldn't be saved in this browser."
    : "The server is unavailable, so this is kept in the browser until it can be saved.";
}

async function getJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw Object.assign(new Error(detail.error || `Request failed (${response.status})`), { status: response.status });
  }
  return response.json();
}

/** Run one of the library's .js data files and pick its value from window.IELTS_LIBRARY (opened from disk). */
function libraryScript(path, pick) {
  return new Promise((resolve, reject) => {
    const missing = () => Object.assign(new Error(`The library file ${path} is missing.`), { status: 404 });
    const script = document.createElement("script");
    script.src = libraryUrl(path);
    script.addEventListener("load", () => {
      script.remove();
      const value = pick(window.IELTS_LIBRARY ?? {});
      if (value) resolve(value);
      else reject(missing());
    });
    script.addEventListener("error", () => {
      script.remove();
      reject(missing());
    });
    document.head.append(script);
  });
}

export function loadIndex() {
  indexPromise ??= (FROM_DISK ? libraryScript("index.js", data => data.index) : getJson(libraryUrl("index.json")))
    .catch(error => {
      indexPromise = undefined;
      throw error;
    });
  return indexPromise;
}

export async function loadTest(book, test) {
  const key = `${book}/${test}`;
  if (!tests.has(key)) {
    const loading = FROM_DISK
      ? libraryScript(`tests/${book}/${test}.js`, data => data.tests?.[key])
      : getJson(libraryUrl(`tests/${book}/${test}.json`));
    tests.set(key, loading.catch(error => {
      tests.delete(key);
      throw error;
    }));
  }
  return tests.get(key);
}

export async function findTest(book, test) {
  const index = await loadIndex();
  const bookEntry = index.books.find(item => item.id === book);
  const summary = bookEntry?.tests.find(item => item.id === test);
  return { index, book: bookEntry, summary };
}

// --- Attempts -------------------------------------------------------------------------------

const byDate = (a, b) => String(b.finishedAt ?? b.date ?? "").localeCompare(String(a.finishedAt ?? a.date ?? ""));

/** The same kind of ID the server gives: time stamp, test and a random tail. */
function newId(attempt) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("Z", "");
  const label = [attempt.book, attempt.test, attempt.skill ?? attempt.kind].filter(Boolean).join("_").replace(/[^A-Za-z0-9_-]/g, "");
  return `${stamp}_${label || "entry"}_${Math.random().toString(36).slice(2, 7)}`.slice(0, 95);
}

function offline() {
  return readJson(OFFLINE_KEY, []);
}

export function listAttempts({ refresh = false } = {}) {
  if (refresh) attemptsPromise = undefined;
  attemptsPromise ??= (async () => {
    if (FROM_DISK) return [...readJson(LOCAL_ATTEMPTS, [])].sort(byDate);
    await flushOffline();
    let saved = [];
    try {
      saved = await getJson("/api/attempts");
    } catch (error) {
      console.warn("Progress server unavailable; showing attempts saved in this browser.", error);
    }
    const pending = offline().filter(item => !saved.some(other => other.id === item.id));
    return [...pending, ...saved].sort(byDate);
  })();
  return attemptsPromise;
}

export async function saveAttempt(attempt) {
  attemptsPromise = undefined;
  if (FROM_DISK) {
    attempt.id ||= newId(attempt);
    attempt.savedAt = new Date().toISOString();
    const others = readJson(LOCAL_ATTEMPTS, []).filter(item => item.id !== attempt.id);
    if (!writeJson(LOCAL_ATTEMPTS, [...others, attempt])) {
      return { attempt, offline: true, error: new Error("This browser's storage is full, so the attempt wasn't saved.") };
    }
    return { attempt, offline: false };
  }
  const exists = Boolean(attempt.id && attempt.savedAt);
  try {
    const saved = await getJson(exists ? `/api/attempts/${encodeURIComponent(attempt.id)}` : "/api/attempts", {
      method: exists ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(attempt),
    });
    return { attempt: saved, offline: false };
  } catch (error) {
    // Keep the work in this browser and try again next time the app loads.
    attempt.id ??= `offline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const queue = offline().filter(item => item.id !== attempt.id);
    queue.push(attempt);
    writeJson(OFFLINE_KEY, queue);
    return { attempt, offline: true, error };
  }
}

async function flushOffline() {
  const queue = offline();
  if (!queue.length) return;
  const remaining = [];
  for (const attempt of queue) {
    try {
      const copy = { ...attempt };
      if (String(copy.id).startsWith("offline-")) delete copy.id;
      delete copy.savedAt;
      await getJson("/api/attempts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(copy) });
    } catch {
      remaining.push(attempt);
    }
  }
  writeJson(OFFLINE_KEY, remaining);
}

export async function getAttempt(id) {
  const all = await listAttempts();
  return all.find(item => item.id === id) ?? null;
}

export async function deleteAttempt(id) {
  attemptsPromise = undefined;
  if (FROM_DISK) {
    // Like the server's trash folder: the entry is set aside, not destroyed.
    const all = readJson(LOCAL_ATTEMPTS, []);
    const gone = all.find(item => item.id === id);
    writeJson(LOCAL_ATTEMPTS, all.filter(item => item.id !== id));
    if (gone) writeJson(LOCAL_TRASH, [...readJson(LOCAL_TRASH, []), { ...gone, deletedAt: new Date().toISOString() }].slice(-100));
    return;
  }
  const queue = offline();
  if (queue.some(item => item.id === id)) {
    writeJson(OFFLINE_KEY, queue.filter(item => item.id !== id));
    return;
  }
  await getJson(`/api/attempts/${encodeURIComponent(id)}`, { method: "DELETE" });
}

// --- Speaking recordings ---------------------------------------------------------------------

/** The browser's own database for recordings when the app is opened from disk. */
function recordingStore(mode, work) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("ielts-logbook", 1);
    open.addEventListener("upgradeneeded", () => open.result.createObjectStore("recordings"));
    open.addEventListener("error", () => reject(open.error));
    open.addEventListener("success", () => {
      const db = open.result;
      const transaction = db.transaction("recordings", mode);
      const request = work(transaction.objectStore("recordings"));
      transaction.addEventListener("complete", () => {
        db.close();
        resolve(request.result);
      });
      transaction.addEventListener("error", () => {
        db.close();
        reject(transaction.error);
      });
    });
  });
}

export async function uploadRecording(name, blob) {
  if (FROM_DISK) {
    await recordingStore("readwrite", store => store.put(blob, name));
    return { saved: name };
  }
  const response = await fetch(`/api/recordings/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "Content-Type": blob.type || "audio/webm" },
    body: blob,
  });
  if (!response.ok) throw new Error("The recording couldn't be saved.");
  return response.json();
}

/** A playable address for a saved Speaking recording, or null if this browser doesn't have it. */
export async function recordingSource(recording) {
  if (!FROM_DISK) return recording.url;
  const blob = await recordingStore("readonly", store => store.get(recording.file)).catch(() => null);
  return blob ? URL.createObjectURL(blob) : null;
}

// --- Settings -------------------------------------------------------------------------------

export const DEFAULT_SETTINGS = {
  candidateName: "",
  candidateNumber: "",
  targetBand: 7,
  listeningCheckMinutes: 2,
  examTextSize: "standard",
  examContrast: "standard",
  defaultMode: "exam",
};

let settings = { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_KEY, {}) };

export async function loadSettings() {
  if (FROM_DISK) return settings;
  try {
    const saved = await getJson("/api/settings");
    settings = { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_KEY, {}), ...saved };
    writeJson(SETTINGS_KEY, settings);
  } catch {
    // The browser copy is enough when the server is unavailable.
  }
  return settings;
}

export function getSettings() {
  return settings;
}

export async function saveSettings(changes) {
  settings = { ...settings, ...changes };
  writeJson(SETTINGS_KEY, settings);
  if (FROM_DISK) return settings;
  try {
    await getJson("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
  } catch {
    // Saved in this browser; the server copy updates next time.
  }
  return settings;
}

// --- Earlier logbook entries ------------------------------------------------------------------

export async function migrateLegacyEntries() {
  if (localStorage.getItem(LEGACY_DONE)) return 0;
  const legacy = readJson(LEGACY_KEY, null);
  if (!Array.isArray(legacy) || !legacy.length) {
    localStorage.setItem(LEGACY_DONE, new Date().toISOString());
    return 0;
  }
  let moved = 0;
  for (const entry of legacy) {
    const id = `journal-${String(entry.id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60) || Date.now()}`;
    const journal = {
      kind: "journal", id, skill: entry.skill, date: entry.date,
      finishedAt: `${entry.date}T12:00:00.000Z`, band: entry.band ?? null,
      title: entry.material ?? "", minutes: null,
      reflection: entry.reflection ?? "", nextStep: entry.nextStep ?? "",
    };
    const result = await saveAttempt(journal);
    if (!result.offline) moved += 1;
  }
  localStorage.setItem(LEGACY_DONE, new Date().toISOString());
  return moved;
}
