// A small static server that behaves like GitHub Pages: the site lives under
// its base path, `/docs/sync` serves `docs/sync.html` and misses get 404.html.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { site } from "./config.mjs";
import { resolveFile, inside } from "./linkcheck.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
  ".sh": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".vtt": "text/vtt; charset=utf-8",
};

export function serve(dir, port, { clients, base = site.base } = {}) {
  const server = http.createServer((req, res) => {
    const { pathname, search } = new URL(req.url, "http://x");
    if (base && (pathname === base || (clients && pathname === "/"))) {
      res.writeHead(301, { Location: `${base}/${search}` });
      return res.end();
    }
    const urlPath = inside(pathname, base);
    if (urlPath === null) {
      res.writeHead(404, { "Content-Type": TYPES[".txt"] });
      return res.end(`Not found. The site is served under ${base}/`);
    }
    if (clients && urlPath === "/__reload") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write(": ok\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    let file = resolveFile(dir, urlPath);
    const status = file ? 200 : 404;
    file ??= path.join(dir, "404.html");
    const ext = path.extname(file);
    const headers = { "Content-Type": TYPES[ext] ?? "application/octet-stream" };
    if (clients) headers["Cache-Control"] = "no-store";
    if (ext === ".html") {
      let html = fs.readFileSync(file, "utf8");
      if (clients) html = html.replace("<body ", "<body data-live ");
      res.writeHead(status, headers);
      return res.end(html);
    }
    const size = fs.statSync(file).size;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (range) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1, "Accept-Ranges": "bytes" });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(status, { ...headers, "Content-Length": size, "Accept-Ranges": "bytes" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok(server)));
}
