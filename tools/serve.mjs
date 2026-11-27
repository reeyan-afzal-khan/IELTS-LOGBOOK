import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = fileURLToPath(new URL("../web/", import.meta.url));
const host = "127.0.0.1";
const port = Number(process.argv[2] ?? 5178);
const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".png", "image/png"],
]);

createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  let path;
  try {
    path = decodeURIComponent(new URL(request.url, `http://${host}`).pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }

  const assetPath = path === "/" ? "index.html" : path.slice(1);
  const contentType = contentTypes.get(extname(assetPath));
  if (!contentType || !assetPath.split("/").every(segment => /^[a-z0-9][a-z0-9._-]*$/i.test(segment))) {
    response.writeHead(404).end();
    return;
  }

  const file = join(webRoot, assetPath);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": info.size,
    "Cache-Control": "no-store",
  });
  if (request.method === "HEAD") response.end();
  else createReadStream(file).on("error", () => response.destroy()).pipe(response);
}).listen(port, host, function () {
  console.log(`IELTS Logbook → http://${host}:${this.address().port}/`);
});
