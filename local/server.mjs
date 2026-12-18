// Runs the whole quiz on your machine: the site from web/ and the real Lambda handler from api/,
// with an in-memory table. No AWS account needed.
// Usage: npm run dev          (http://localhost:8787)
//        HOST=0.0.0.0 npm run dev   to let phones on the same Wi-Fi join (open the presenter via your LAN IP)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

process.env.TABLE_NAME ||= "local";
const { handler } = await import("../api/index.mjs");

const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || "127.0.0.1";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };

const readBody = (req) => new Promise((res, rej) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => res(b)); req.on("error", rej); });

createServer(async (req, res) => {
  const url = new URL(req.url, "http://local");
  try {
    if (url.pathname.startsWith("/api/") || req.method === "OPTIONS") {
      const body = await readBody(req);
      const out = await handler({
        requestContext: { http: { method: req.method } },
        rawPath: url.pathname,
        queryStringParameters: url.searchParams.size ? Object.fromEntries(url.searchParams) : undefined,
        body: body || undefined,
        isBase64Encoded: false,
      });
      // Same CORS headers the HTTP API adds in AWS (CorsConfiguration in infra/template.yaml).
      const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type" };
      res.writeHead(out.statusCode, { ...(out.headers || {}), ...cors });
      return res.end(out.body || "");
    }
    if (url.pathname === "/config.js") {
      res.writeHead(200, { "content-type": TYPES[".js"], "cache-control": "no-store" });
      return res.end('window.QUIZ_API = "";\n'); // same origin
    }
    const rel = normalize(decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)).replace(/^([/\\])+/, "");
    if (rel.startsWith("..")) { res.writeHead(400); return res.end(); }
    const data = await readFile(join(WEB, rel));
    res.writeHead(200, { "content-type": TYPES[extname(rel)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  } catch (e) {
    res.writeHead(e.code === "ENOENT" ? 404 : 500, { "content-type": "text/plain" });
    res.end(e.code === "ENOENT" ? "Not found" : "Server error");
    if (e.code !== "ENOENT") console.error(e);
  }
}).listen(PORT, HOST, () => {
  console.log(`Live quiz running locally (in-memory data, nothing is sent to AWS)`);
  console.log(`  Presenter: http://${HOST === "0.0.0.0" ? "<your-LAN-IP>" : "localhost"}:${PORT}/host.html`);
  console.log(`  Players:   http://${HOST === "0.0.0.0" ? "<your-LAN-IP>" : "localhost"}:${PORT}/`);
});
