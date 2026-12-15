// IELTS Logbook local server.
//
// Serves the app (web/), the practice library (data/library/), and a small API that
// keeps your progress as plain JSON files in data/progress/:
//
//   GET    /api/attempts            every saved attempt and logbook entry
//   POST   /api/attempts            save a new attempt (JSON)
//   PUT    /api/attempts/<id>       replace an attempt (reflections, self-marking)
//   DELETE /api/attempts/<id>       move an attempt to data/progress/trash/
//   PUT    /api/recordings/<name>   save a Speaking recording (audio/webm or audio/ogg)
//   GET    /api/settings, PUT /api/settings
//
// Usage: node tools/serve.mjs [port] [--open] [--progress <folder>]
//   --progress keeps progress in another folder, e.g. to try the app with sample data.

import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const fromTools = relative => fileURLToPath(new URL(relative, import.meta.url));
const webRoot = fromTools("../web/");
const libraryRoot = fromTools("../data/library/");
const args = process.argv.slice(2);
const progressFlag = args.indexOf("--progress");
const progressRoot = progressFlag >= 0 && args[progressFlag + 1] ? resolve(args[progressFlag + 1]) : fromTools("../data/progress/");
const attemptsDir = join(progressRoot, "attempts");
const trashDir = join(progressRoot, "trash");
const recordingsDir = join(progressRoot, "recordings");
const settingsFile = join(progressRoot, "settings.json");

const host = "127.0.0.1";
const open = args.includes("--open");
const positionals = args.filter((arg, index) => arg !== "--open" && arg !== "--progress" && !(progressFlag >= 0 && index === progressFlag + 1));
const port = Number(positionals[0] ?? 5178);
if (positionals.length > 1 || !Number.isInteger(port) || port < 0 || port > 65535) {
  console.error("Usage: node tools/serve.mjs [port] [--open] [--progress <folder>]");
  process.exit(1);
}

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".mp3", "audio/mpeg"],
  [".webm", "audio/webm"],
  [".ogg", "audio/ogg"],
  [".m4a", "audio/mp4"],
]);
const ranged = new Set([".mp3", ".webm", ".ogg", ".m4a"]);
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{5,95}$/;
const recordingPattern = /^([A-Za-z0-9][A-Za-z0-9_-]{5,95})\.(webm|ogg|m4a)$/;
const MAX_JSON = 4 * 1024 * 1024;
const MAX_RECORDING = 80 * 1024 * 1024;

function send(request, response, status, body, headers = {}) {
  const buffer = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": typeof body === "string" || Buffer.isBuffer(body) ? "text/plain; charset=utf-8" : types.get(".json"),
    "Content-Length": Buffer.byteLength(buffer),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(request.method === "HEAD" ? undefined : buffer);
}

const fail = (request, response, status, message) => send(request, response, status, { error: message });

// Only this app may change progress: reject other sites (Origin) and DNS rebinding (Host).
function trusted(request) {
  const allowedHosts = new Set([`${host}:${server.address().port}`, `localhost:${server.address().port}`]);
  if (!allowedHosts.has(request.headers.host)) return false;
  const origin = request.headers.origin;
  return !origin || [...allowedHosts].some(allowed => origin === `http://${allowed}`);
}

async function readBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(request) {
  if (!/^application\/json\b/i.test(request.headers["content-type"] ?? "")) {
    throw Object.assign(new Error("Send JSON"), { status: 415 });
  }
  try {
    return JSON.parse((await readBody(request, MAX_JSON)).toString("utf8"));
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  }
}

async function writeAtomic(file, content) {
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
}

function newId(attempt) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("Z", "");
  const label = [attempt.book, attempt.test, attempt.skill ?? attempt.kind].filter(Boolean).join("_").replace(/[^A-Za-z0-9_-]/g, "");
  return `${stamp}_${label || "entry"}_${Math.random().toString(36).slice(2, 7)}`.slice(0, 95);
}

function validAttempt(attempt) {
  return attempt && typeof attempt === "object" && !Array.isArray(attempt)
    && ["test", "journal"].includes(attempt.kind)
    && (attempt.kind === "journal" || ["listening", "reading", "writing", "speaking"].includes(attempt.skill));
}

async function listAttempts() {
  await mkdir(attemptsDir, { recursive: true });
  const names = (await readdir(attemptsDir)).filter(name => name.endsWith(".json"));
  const attempts = await Promise.all(names.map(async name => {
    try {
      return JSON.parse(await readFile(join(attemptsDir, name), "utf8"));
    } catch {
      console.warn(`Skipping unreadable attempt file ${name}`);
      return null;
    }
  }));
  return attempts.filter(Boolean).sort((a, b) => String(b.finishedAt ?? b.date ?? "").localeCompare(String(a.finishedAt ?? a.date ?? "")));
}

async function api(request, response, path) {
  if (request.method !== "GET" && request.method !== "HEAD" && !trusted(request)) {
    fail(request, response, 403, "Requests must come from the IELTS Logbook app.");
    return;
  }
  const [, , resource, id] = path.split("/");
  try {
    if (resource === "attempts" && !id) {
      if (request.method === "GET" || request.method === "HEAD") {
        send(request, response, 200, await listAttempts());
        return;
      }
      if (request.method === "POST") {
        const attempt = await readJson(request);
        if (!validAttempt(attempt)) return fail(request, response, 422, "That attempt is missing its kind or skill.");
        if (!idPattern.test(attempt.id ?? "")) attempt.id = newId(attempt);
        attempt.savedAt = new Date().toISOString();
        await mkdir(attemptsDir, { recursive: true });
        await writeAtomic(join(attemptsDir, `${attempt.id}.json`), JSON.stringify(attempt, null, 1));
        send(request, response, 201, attempt);
        return;
      }
    }
    if (resource === "attempts" && id) {
      if (!idPattern.test(id)) return fail(request, response, 400, "Invalid attempt ID.");
      const file = join(attemptsDir, `${id}.json`);
      const exists = await stat(file).then(info => info.isFile(), () => false);
      if (request.method === "GET") {
        if (!exists) return fail(request, response, 404, "Attempt not found.");
        send(request, response, 200, JSON.parse(await readFile(file, "utf8")));
        return;
      }
      if (request.method === "PUT") {
        const attempt = await readJson(request);
        if (!validAttempt(attempt) || attempt.id !== id) return fail(request, response, 422, "The attempt does not match its ID.");
        attempt.savedAt = new Date().toISOString();
        await mkdir(attemptsDir, { recursive: true });
        await writeAtomic(file, JSON.stringify(attempt, null, 1));
        send(request, response, 200, attempt);
        return;
      }
      if (request.method === "DELETE") {
        if (!exists) return fail(request, response, 404, "Attempt not found.");
        await mkdir(trashDir, { recursive: true });
        await rename(file, join(trashDir, `${id}.json`));
        send(request, response, 200, { deleted: id, trash: `data/progress/trash/${id}.json` });
        return;
      }
    }
    if (resource === "recordings" && id && request.method === "PUT") {
      const match = recordingPattern.exec(id);
      if (!match) return fail(request, response, 400, "Invalid recording name.");
      if (!/^audio\//i.test(request.headers["content-type"] ?? "")) return fail(request, response, 415, "Send audio.");
      const body = await readBody(request, MAX_RECORDING);
      await mkdir(recordingsDir, { recursive: true });
      await writeAtomic(join(recordingsDir, id), body);
      send(request, response, 201, { saved: id, url: `/recordings/${id}` });
      return;
    }
    if (resource === "settings" && !id) {
      if (request.method === "GET") {
        const saved = await readFile(settingsFile, "utf8").then(JSON.parse, () => ({}));
        send(request, response, 200, saved);
        return;
      }
      if (request.method === "PUT") {
        const settings = await readJson(request);
        await mkdir(progressRoot, { recursive: true });
        await writeAtomic(settingsFile, JSON.stringify(settings, null, 1));
        send(request, response, 200, settings);
        return;
      }
    }
    fail(request, response, 404, "Unknown API route.");
  } catch (error) {
    if (error.status) fail(request, response, error.status, error.message);
    else {
      console.error("API error:", error);
      fail(request, response, 500, "The server couldn't save your progress. Check the terminal for details.");
    }
  }
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

async function serveFile(request, response, root, relative) {
  const segments = relative.split("/");
  if (!segments.every(segment => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(segment) && !segment.includes(".."))) {
    response.writeHead(404).end();
    return;
  }
  const extension = extname(relative).toLowerCase();
  const type = types.get(extension);
  const file = join(root, ...segments);
  const info = await stat(file).catch(() => null);
  if (!type || !info?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  const headers = {
    "Content-Type": type,
    "Content-Length": info.size,
    "X-Content-Type-Options": "nosniff",
    // The library's pictures and recordings change only when rebuilt, so the browser may keep them
    // for an hour; its data files (index.js and each test's .js) are always checked, so a rebuild
    // shows at once.
    "Cache-Control": root === libraryRoot && extension !== ".js" && extension !== ".json" ? "max-age=3600" : "no-cache",
  };
  if (relative === "index.html") {
    headers["X-IELTS-Logbook"] = "2";
    // The page reads this through the Navigation Timing API to know it can use /library and /api.
    headers["Server-Timing"] = "ielts-logbook";
  }
  let range;
  if (ranged.has(extension)) {
    headers["Accept-Ranges"] = "bytes";
    if (request.method === "GET" && request.headers.range) {
      range = byteRange(request.headers.range, info.size);
      if (!range) {
        response.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
        return;
      }
      headers["Content-Range"] = `bytes ${range.start}-${range.end}/${info.size}`;
      headers["Content-Length"] = range.end - range.start + 1;
    }
  }
  response.writeHead(range ? 206 : 200, headers);
  if (request.method === "HEAD") response.end();
  else createReadStream(file, range).on("error", () => response.destroy()).pipe(response);
}

const server = createServer(async (request, response) => {
  let path;
  try {
    path = decodeURIComponent(new URL(request.url, `http://${host}`).pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  if (path.startsWith("/api/")) {
    await api(request, response, path);
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  if (path.startsWith("/library/")) await serveFile(request, response, libraryRoot, path.slice("/library/".length));
  else if (path.startsWith("/recordings/")) await serveFile(request, response, recordingsDir, path.slice("/recordings/".length));
  else await serveFile(request, response, webRoot, path === "/" ? "index.html" : path.slice(1));
});

function openBrowser(url) {
  const launch = process.platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler"]
    : [process.platform === "darwin" ? "open" : "xdg-open"];
  const [command, ...before] = launch;
  execFile(command, [...before, url], { windowsHide: true }, error => {
    if (error) console.error(`Could not open the browser. Open ${url} directly.`);
  });
}

server.on("error", async error => {
  const url = `http://${host}:${port}/`;
  if (error.code === "EADDRINUSE") {
    const existing = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (existing?.ok && existing.headers.get("X-IELTS-Logbook")) {
      console.log(`IELTS Logbook is already running at ${url}`);
      if (open) openBrowser(url);
      return;
    }
  }
  console.error(`Could not start IELTS Logbook at ${url} (${error.code ?? error.message}). Try a different port.`);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  const url = `http://${host}:${server.address().port}/`;
  console.log(`IELTS Logbook → ${url}`);
  console.log(`Progress is saved in ${progressRoot}`);
  if (open) openBrowser(url);
});
