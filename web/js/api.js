// Loading the practice library and saving progress.
//
// The app runs in one of three modes:
//   server  Served by tools/serve.mjs, which marks the page with a Server-Timing entry. The library
//           comes over HTTP (/library) and progress is saved as files in data/progress (/api).
//   disk    web/index.html opened from the project folder, with the library beside it in data/library:
//           straight from disk (file://) or through any web server on this computer, such as VS Code's
//           Live Server. Browsers refuse fetch() for files on disk, so the library's data files are run
//           as <script> tags (each is a script holding JSON).
//   folder  A static copy of the app. GitHub Pages serves the complete library at ./library/.
//           Copies without that library can also read a user-selected folder, with its index
//           saved in this browser for the dashboard and logbook.
// Away from the server, progress stays in this browser: attempts and settings in localStorage,
// Speaking recordings and the chosen library folder in IndexedDB.
//
// Each Academic test lives in its own folder, e.g. books/21/test-1/reading.js.
import { readJson, writeJson, SKILLS } from "./util.js";

function servedByLogbook() {
  try {
    return performance.getEntriesByType("navigation")[0]?.serverTiming?.some(entry => entry.name === "ielts-logbook") ?? false;
  } catch {
    return false;
  }
}

/**
 * A page from this computer whose folder is the project's web/, so data/library is beside it. Only this
 * computer's own addresses count: a public copy never goes looking for more than the tests it comes with.
 */
function besideLibrary() {
  return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(location.hostname) && /\/web\/(index\.html)?$/.test(location.pathname);
}

export const MODE = location.protocol === "file:" ? "disk" : servedByLogbook() ? "server" : besideLibrary() ? "disk" : "folder";
/** Progress is kept in this browser rather than as files in data/progress. */
export const BROWSER_PROGRESS = MODE !== "server";

const LIBRARY = { server: "/library/", disk: "../data/library/", folder: "./library/" }[MODE];
const LIBRARY_FILES = /\.(js|json|webp|svg|webm|mp3|ogg|m4a)$/i;
const NOT_A_LIBRARY = "That folder doesn't hold an IELTS Logbook library. Choose data/library, or the IELTS-LOGBOOK folder that contains it.";
const OFFLINE_KEY = "ielts.offline-attempts.v1";
const LOCAL_ATTEMPTS = "ielts.attempts.v1";
const LOCAL_TRASH = "ielts.trash.v1";
const SETTINGS_KEY = "ielts.settings.v1";
const LEGACY_KEY = "ielts-logbook.entries.v1";
const LEGACY_DONE = "ielts-logbook.entries.migrated";

let indexPromise;
const tests = new Map();
let attemptsPromise;
/**
 * The library folder picked in folder mode: { name, root, files, dirs, urls }. root is its directory
 * handle (null for a folder input, which lists every file up front); files holds each File once looked
 * up, dirs the subfolders found so far and urls the object URLs made for pages and recordings.
 */
let folder = null;
/** Which index a static site uses until your folder is open: "saved" or "site" (see librarySource). */
let indexSource = null;

/** What a delete does, for the confirmation dialogs. */
export const TRASH_NOTE = BROWSER_PROGRESS
  ? "It leaves your logbook; a copy is kept in this browser's trash."
  : "It moves to data/progress/trash, so you can restore it by moving the file back.";

/** What to tell the user when a save didn't reach its usual place, or null when it did. */
export function saveWarning(result) {
  if (result.failed) return "The attempt couldn't be saved. Keep this page open and free some browser storage, then try again.";
  if (!result.offline) return null;
  return BROWSER_PROGRESS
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

const missingFile = path => Object.assign(new Error(`The library file ${path} is missing.`), { status: 404 });

// Older copies picked from a folder can still be used without a rebuild.
const LEGACY_FOLDERS = { listening: "1.listening", reading: "2.reading", writing: "3.writing", speaking: "4.speaking" };
const noLibrary = () => Object.assign(new Error("Open your library folder first."), { status: "no-library" });

// --- The library ----------------------------------------------------------------------------

/** The address of a library file (a page image or recording) to put in src. */
export function libraryUrl(path) {
  // Only a static site has a folder. Until it's open, what's shown came from the site's own library.
  if (!folder) return `${LIBRARY}${path}`;
  const file = folder.files.get(path);
  if (!file) return "";
  let url = folder.urls.get(path);
  if (!url) {
    url = URL.createObjectURL(file);
    folder.urls.set(path, url);
  }
  return url;
}

/** Run one of the library's .js data files and pick its value from window.IELTS_LIBRARY (disk mode). */
function libraryScript(path, pick) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = libraryUrl(path);
    script.addEventListener("load", () => {
      script.remove();
      const value = pick(window.IELTS_LIBRARY ?? {});
      if (value) resolve(value);
      else reject(missingFile(path));
    });
    script.addEventListener("error", () => {
      script.remove();
      reject(missingFile(path));
    });
    document.head.append(script);
  });
}

/**
 * The JSON inside a library data file: "(window.IELTS_LIBRARY = ...)<slot> = {...};".
 * Opened from disk the app runs these files as scripts; everywhere else it reads the JSON.
 */
function libraryScriptData(text, path) {
  const start = text.indexOf(" = ", text.indexOf("})"));
  const end = text.lastIndexOf(";");
  if (start < 0 || end <= start) throw missingFile(path);
  return JSON.parse(text.slice(start + 3, end));
}

/** A file in the picked library folder (folder mode), looked up the first time it's needed. */
async function folderFile(path) {
  const current = folder;
  if (!current) throw noLibrary();
  const known = current.files.get(path);
  if (known) return known;
  if (!current.root) throw missingFile(path);
  const names = path.split("/");
  const name = names.pop();
  try {
    let directory = current.root;
    for (let depth = 1; depth <= names.length; depth += 1) {
      const at = names.slice(0, depth).join("/");
      if (!current.dirs.has(at)) {
        const parent = directory;
        current.dirs.set(at, parent.getDirectoryHandle(names[depth - 1]).catch(error => {
          current.dirs.delete(at);
          throw error;
        }));
      }
      directory = await current.dirs.get(at);
    }
    const file = await (await directory.getFileHandle(name)).getFile();
    current.files.set(path, file);
    return file;
  } catch {
    throw missingFile(path);
  }
}

/** Read a library data file from the picked library folder (folder mode). */
async function folderData(path) {
  return libraryScriptData(await (await folderFile(path)).text(), path);
}

/** The library files a test shows: page images, recordings and the pictures inside its papers. */
function libraryPaths(value, found = new Set()) {
  if (typeof value === "string") {
    for (const [, src] of value.matchAll(/<img\b[^>]*?\bsrc="([^"]+)"/gi)) found.add(src);
  } else if (Array.isArray(value)) {
    for (const item of value) libraryPaths(item, found);
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "src" && typeof item === "string") found.add(item);
      else libraryPaths(item, found);
    }
  }
  return found;
}

async function served(path) {
  const response = await fetch(`${LIBRARY}${path}`);
  if (response.status === 404) throw missingFile(path);
  if (!response.ok) throw Object.assign(new Error(`Request failed (${response.status})`), { status: response.status });
  return libraryScriptData(await response.text(), path);
}

let sitePromise;
let siteHasWriting = false;
/** The index of the static site's own library, or null when this copy of the app has none. */
function siteIndex() {
  sitePromise ??= served("index.js").then(index => {
    siteHasWriting = Boolean(index.samples?.writing);
    return index;
  }).catch(error => {
    if (error.status === 404) return null;
    // The connection failed, which says nothing about the library: ask again next time.
    sitePromise = undefined;
    throw error;
  });
  return sitePromise;
}

/** A data file from the static site's own library. Whatever it doesn't hold needs your folder. */
async function siteData(path) {
  const index = await siteIndex();
  const published = path === "samples/writing.js" ? index?.samples?.writing
    : index?.books.some(book => book.tests.some(test => path.startsWith(`${test.folder}/`)));
  if (!published) throw noLibrary();
  return served(path);
}

function libraryData(path, key) {
  if (MODE === "disk") return libraryScript(`${path}.js`, data => (key ? data.tests?.[key] : data.index));
  if (MODE === "folder") return folder ? folderData(`${path}.js`) : siteData(`${path}.js`);
  return served(`${path}.js`);
}

export function loadIndex() {
  indexPromise ??= (async () => {
    if (MODE !== "folder") return libraryData("index");
    if (folder) {
      const index = await libraryData("index");
      database("cache", "readwrite", store => store.put(index, "index")).catch(() => {});
      return index;
    }
    // A folder index left by an older deployment must not hide the online library.
    const site = await siteIndex();
    if (site) {
      indexSource = "site";
      return site;
    }
    const saved = await database("cache", "readonly", store => store.get("index")).catch(() => null);
    if (!saved) throw noLibrary();
    indexSource = "saved";
    return saved;
  })().then(index => ({
    ...index,
    books: index.books.filter(book => /^\d{2}$/.test(book.id) || book.id === "originals")
      .map(book => ({ ...book, tests: book.tests.filter(test => test.track === "academic") }))
      .filter(book => book.tests.length),
  })).catch(error => {
    indexPromise = undefined;
    throw error;
  });
  return indexPromise;
}

/** The library can be listed: always, except on a static site with no tests of its own before a folder is open. */
export async function libraryReady() {
  if (MODE !== "folder" || folder) return true;
  return loadIndex().then(() => true, error => error.status !== "no-library");
}

/**
 * Where the tests on a static site come from: your "folder", open now; its "saved" index, kept from
 * your last visit; or the "site" itself. Null outside folder mode and before the index has loaded.
 */
export const librarySource = () => (folder ? "folder" : indexSource);

/** A phone or tablet. Some tablets claim to be computers (iPads, and Android in desktop mode), but touch gives them away. */
const handheld = () => /Android|iPhone|iPad/.test(navigator.userAgent)
  || (window.matchMedia("(pointer: coarse)").matches && !/Windows/.test(navigator.userAgent));

/**
 * Only offer to supplement a limited, tests-only site on a computer.
 */
export const canAddFolder = () => librarySource() === "site" && !siteHasWriting && !handheld();

/** The static site comes with tests of its own. */
export async function siteHasTests() {
  return MODE === "folder" && Boolean(await siteIndex().catch(() => null));
}

/** One skill of a test, or null when the library has none. */
async function loadSkill(book, test, skill, directory) {
  const path = directory ? `${directory}/${skill}` : `${LEGACY_FOLDERS[skill]}/${book}/${test}`;
  try {
    const { schema, book: _book, test: _test, ...data } = await libraryData(path, path);
    return data;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

/** Make sure libraryUrl() can show these library files (folder mode looks each one up once). */
export async function prepareFiles(paths) {
  if (!folder) return;
  await Promise.all([...paths].filter(path => !/^(?:[a-z]+:|\/\/)/i.test(path)).map(path => folderFile(path).catch(() => null)));
}

/** A test with each of its skills: { book, bookTitle, id, title, track, listening, reading, writing, speaking }. */
export async function loadTest(book, test) {
  const key = `${book}/${test}`;
  if (!tests.has(key)) {
    tests.set(key, (async () => {
      const { book: entry, summary } = await findTest(book, test);
      if (!summary) throw missingFile(key);
      let data;
      if (summary.file) {
        // Schema 2 stored the complete test in a single script.
        data = await libraryData(summary.file.replace(/\.js$/, ""), key);
      } else {
        const skills = SKILLS.filter(skill => summary[skill]);
        const found = await Promise.all(skills.map(skill => loadSkill(book, test, skill, summary.folder)));
        if (!found.some(Boolean)) throw missingFile(summary.folder ?? key);
        data = { book, bookTitle: entry.title, id: test, title: summary.title, track: summary.track };
        skills.forEach((skill, at) => {
          if (!found[at]) return;
          const { bookTitle, title, ...content } = found[at];
          data[skill] = content;
        });
      }
      // Look up the test's pages and recordings now, so libraryUrl() has them the moment they're shown.
      await prepareFiles(libraryPaths(data));
      return data;
    })().catch(error => {
      tests.delete(key);
      throw error;
    }));
  }
  return tests.get(key);
}

let samplesPromise;
/** The Writing samples: { task1: [...], task2: [...] }, or null when the library has none. */
export function loadSamples() {
  samplesPromise ??= libraryData("samples/writing", "samples/writing").then(async ({ schema, ...data }) => {
    await prepareFiles(data.task1.flatMap(({ figure }) => [figure?.src, figure?.original?.src]).filter(Boolean));
    return data;
  }).catch(error => {
    samplesPromise = undefined;
    if (error.status === 404) return null;
    throw error;
  });
  return samplesPromise;
}

// What a link is about to open can start loading early. If that fails, opening it says why.
const early = () => MODE === "folder" && !navigator.connection?.saveData;
export function prepareTest(book, test) {
  if (early()) loadTest(book, test).catch(() => {});
}
export function prepareSamples() {
  if (early()) loadSamples().catch(() => {});
}

export async function findTest(book, test) {
  const index = await loadIndex();
  const bookEntry = index.books.find(item => item.id === book);
  const summary = bookEntry?.tests.find(item => item.id === test);
  return { index, book: bookEntry, summary };
}

// --- The library folder (folder mode) ----------------------------------------------------------

/** The browser can open a folder and remember it (the File System Access API, in Edge and Chrome). */
export const canPickFolder = () => typeof window.showDirectoryPicker === "function";

/** The name of the library folder in use, or null before one is chosen. */
export const libraryFolder = () => folder?.name ?? null;

/** The folder itself, or its data/library or library subfolder, whichever holds index.js. */
async function libraryRoot(handle) {
  for (const route of [[], ["library"], ["data", "library"]]) {
    try {
      let directory = handle;
      for (const name of route) directory = await directory.getDirectoryHandle(name);
      await directory.getFileHandle("index.js");
      return directory;
    } catch {
      // Not here; try the next place.
    }
  }
  throw new Error(NOT_A_LIBRARY);
}

/** The files of an <input webkitdirectory>, which carry their path inside the chosen folder. */
function filesFromInput(list) {
  const all = [...list].map(file => [file.webkitRelativePath || file.name, file]);
  const index = all.map(([path]) => path)
    .filter(path => /(^|\/)index\.js$/.test(path))
    .sort((a, b) => a.length - b.length)
    .find(path => all.some(([other]) => ["books", "tests", ...Object.values(LEGACY_FOLDERS)]
      .some(name => other.startsWith(`${path.slice(0, -"index.js".length)}${name}/`))));
  if (!index) throw new Error(NOT_A_LIBRARY);
  const base = index.slice(0, -"index.js".length);
  const files = new Map(all.filter(([path]) => path.startsWith(base) && LIBRARY_FILES.test(path))
    .map(([path, file]) => [path.slice(base.length), file]));
  return { name: base.split("/").filter(Boolean).pop() ?? "library", files };
}

/**
 * Use a library folder: a directory handle from the folder picker, or the files of a folder input.
 * Nothing is read yet: each file is looked up when a test first needs it, so this is immediate.
 */
export async function connectFolder({ handle, files: list }) {
  let found;
  if (handle) {
    const root = await libraryRoot(handle);
    found = { name: root.name, root, files: new Map() };
  } else {
    found = { ...filesFromInput(list), root: null };
    if (!found.files.has("index.js")) throw new Error(NOT_A_LIBRARY);
  }
  folder?.urls.forEach(url => URL.revokeObjectURL(url));
  folder = { ...found, dirs: new Map(), urls: new Map() };
  indexPromise = undefined;
  samplesPromise = undefined;
  tests.clear();
  // Remember the folder, so next time it opens with one click (or none, if the browser allows).
  if (handle) await database("handles", "readwrite", store => store.put(handle, "library")).catch(() => {});
  return folder.name;
}

/** The folder chosen last time, if this browser can reopen it. */
export async function rememberedFolder() {
  if (MODE !== "folder" || !canPickFolder()) return null;
  return (await database("handles", "readonly", store => store.get("library")).catch(() => null)) ?? null;
}

/** Reopen the remembered folder without asking, when the browser still allows reading it. */
export async function reconnectFolder() {
  // A site with its own study library no longer needs a previously granted directory handle.
  if (MODE !== "folder" || !canPickFolder() || (await siteIndex().catch(() => null))?.samples?.writing) return false;
  const handle = await rememberedFolder();
  if (!handle) return false;
  try {
    if (await handle.queryPermission({ mode: "read" }) !== "granted") return false;
    await connectFolder({ handle });
    return true;
  } catch {
    return false;
  }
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

// A refresh may replay an older copy while a review is saving new notes. Keep
// server operations in order, and re-read the queue before clearing any entry.
let progressPending = Promise.resolve();
function inOrder(work) {
  const result = progressPending.then(work);
  progressPending = result.catch(() => {});
  return result;
}

function clearQueued(previous) {
  if (!previous) return;
  const queue = offline();
  const current = queue.find(item => item.id === previous.id);
  if (JSON.stringify(current) === JSON.stringify(previous)) {
    writeJson(OFFLINE_KEY, queue.filter(item => item.id !== previous.id));
  }
}

function sendAttempt(attempt, create = false) {
  // The local server accepts a client-supplied ID on POST and upserts by ID on PUT.
  return getJson(create ? "/api/attempts" : `/api/attempts/${encodeURIComponent(attempt.id)}`, {
    method: create ? "POST" : "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(attempt),
  });
}

async function serverAttempts() {
  let saved;
  try {
    saved = await getJson("/api/attempts");
  } catch (error) {
    console.warn("Progress server unavailable; showing attempts saved in this browser.", error);
    return offline().sort(byDate);
  }
  const byId = new Map(saved.map(item => [item.id, item]));
  for (const attempt of offline()) {
    const remote = byId.get(attempt.id);
    if (remote && remote.savedAt !== attempt.savedAt) {
      // Lost acknowledgement, or the server copy was edited separately. Only
      // clear an exact match. A conflicting local edit remains available for review.
      if (JSON.stringify({ ...attempt, savedAt: remote.savedAt }) === JSON.stringify(remote)) {
        clearQueued(attempt);
      } else {
        console.warn("Keeping a pending edit because the server version changed.", attempt.id);
      }
      continue;
    }
    try {
      byId.set(attempt.id, await sendAttempt(attempt));
      clearQueued(attempt);
    } catch {
      // Another refresh will retry this entry with the same ID.
    }
  }
  // A pending edit must stay visible even if there's an older server copy.
  for (const item of offline()) byId.set(item.id, item);
  return [...byId.values()].sort(byDate);
}

export function listAttempts({ refresh = false } = {}) {
  if (refresh) attemptsPromise = undefined;
  attemptsPromise ??= BROWSER_PROGRESS
    ? Promise.resolve([...readJson(LOCAL_ATTEMPTS, [])].sort(byDate))
    : inOrder(serverAttempts);
  return attemptsPromise;
}

export async function saveAttempt(attempt) {
  attemptsPromise = undefined;
  // Allocate before the first request. A lost response must not create a second
  // attempt, and an offline review URL must still work after reconnection.
  const create = !attempt.id;
  attempt.id ||= newId(attempt);
  if (BROWSER_PROGRESS) {
    attempt.savedAt = new Date().toISOString();
    const others = readJson(LOCAL_ATTEMPTS, []).filter(item => item.id !== attempt.id);
    if (!writeJson(LOCAL_ATTEMPTS, [...others, attempt])) {
      return { attempt, offline: true, failed: true, error: new Error("This browser's storage is full, so the attempt wasn't saved.") };
    }
    return { attempt, offline: false };
  }
  return inOrder(async () => {
    const previous = offline().find(item => item.id === attempt.id);
    try {
      const saved = await sendAttempt(attempt, create);
      clearQueued(previous);
      return { attempt: saved, offline: false };
    } catch (error) {
      const queue = offline().filter(item => item.id !== attempt.id);
      queue.push(attempt);
      return { attempt, offline: true, failed: !writeJson(OFFLINE_KEY, queue), error };
    }
  });
}

export async function getAttempt(id) {
  const all = await listAttempts();
  return all.find(item => item.id === id) ?? null;
}

export async function deleteAttempt(id) {
  attemptsPromise = undefined;
  if (BROWSER_PROGRESS) {
    // Like the server's trash folder: the entry is set aside, not destroyed.
    const all = readJson(LOCAL_ATTEMPTS, []);
    const gone = all.find(item => item.id === id);
    writeJson(LOCAL_ATTEMPTS, all.filter(item => item.id !== id));
    if (gone) writeJson(LOCAL_TRASH, [...readJson(LOCAL_TRASH, []), { ...gone, deletedAt: new Date().toISOString() }].slice(-100));
    return;
  }
  return inOrder(async () => {
    const pending = offline().find(item => item.id === id);
    if (!pending || pending.savedAt) await getJson(`/api/attempts/${encodeURIComponent(id)}`, { method: "DELETE" });
    clearQueued(pending);
  });
}

// --- This browser's database: Speaking recordings, the library folder and its index -------------

function database(storeName, mode, work) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("ielts-logbook", 3);
    open.addEventListener("upgradeneeded", () => {
      for (const name of ["recordings", "handles", "cache"]) {
        if (!open.result.objectStoreNames.contains(name)) open.result.createObjectStore(name);
      }
    });
    open.addEventListener("error", () => reject(open.error));
    open.addEventListener("success", () => {
      const db = open.result;
      try {
        const transaction = db.transaction(storeName, mode);
        const request = work(transaction.objectStore(storeName));
        transaction.addEventListener("complete", () => {
          db.close();
          resolve(request.result);
        });
        const fail = () => {
          db.close();
          reject(transaction.error);
        };
        transaction.addEventListener("error", fail);
        transaction.addEventListener("abort", fail);
      } catch (error) {
        // For example a value the browser can't store: fail the promise rather than leave it hanging.
        db.close();
        reject(error);
      }
    });
  });
}

export async function uploadRecording(name, blob) {
  if (BROWSER_PROGRESS) {
    await database("recordings", "readwrite", store => store.put(blob, name));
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
  if (!BROWSER_PROGRESS) return recording.url;
  const blob = await database("recordings", "readonly", store => store.get(recording.file)).catch(() => null);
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
  if (BROWSER_PROGRESS) return settings;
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
  if (BROWSER_PROGRESS) return settings;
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
