// Loading the practice library and saving progress through the local server.
import { readJson, writeJson } from "./util.js";

const LIBRARY = "/library/";
const OFFLINE_KEY = "ielts.offline-attempts.v1";
const SETTINGS_KEY = "ielts.settings.v1";
const LEGACY_KEY = "ielts-logbook.entries.v1";
const LEGACY_DONE = "ielts-logbook.entries.migrated";

let indexPromise;
const tests = new Map();
let attemptsPromise;

export const libraryUrl = path => `${LIBRARY}${path}`;

async function getJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw Object.assign(new Error(detail.error || `Request failed (${response.status})`), { status: response.status });
  }
  return response.json();
}

export function loadIndex() {
  indexPromise ??= getJson(libraryUrl("index.json")).catch(error => {
    indexPromise = undefined;
    throw error;
  });
  return indexPromise;
}

export async function loadTest(book, test) {
  const key = `${book}/${test}`;
  if (!tests.has(key)) {
    tests.set(key, getJson(libraryUrl(`tests/${book}/${test}.json`)).catch(error => {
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

function offline() {
  return readJson(OFFLINE_KEY, []);
}

export function listAttempts({ refresh = false } = {}) {
  if (refresh) attemptsPromise = undefined;
  attemptsPromise ??= (async () => {
    await flushOffline();
    let saved = [];
    try {
      saved = await getJson("/api/attempts");
    } catch (error) {
      console.warn("Progress server unavailable; showing attempts saved in this browser.", error);
    }
    const pending = offline().filter(item => !saved.some(other => other.id === item.id));
    return [...pending, ...saved].sort((a, b) => String(b.finishedAt ?? b.date ?? "").localeCompare(String(a.finishedAt ?? a.date ?? "")));
  })();
  return attemptsPromise;
}

export async function saveAttempt(attempt) {
  attemptsPromise = undefined;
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
  const queue = offline();
  if (queue.some(item => item.id === id)) {
    writeJson(OFFLINE_KEY, queue.filter(item => item.id !== id));
    return;
  }
  await getJson(`/api/attempts/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function uploadRecording(name, blob) {
  const response = await fetch(`/api/recordings/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "Content-Type": blob.type || "audio/webm" },
    body: blob,
  });
  if (!response.ok) throw new Error("The recording couldn't be saved.");
  return response.json();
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
