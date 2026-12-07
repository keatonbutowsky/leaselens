// Local dev server: serves static files and routes /api/<name> to api/<name>.js (same handler signature as Vercel).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const port = Number(process.env.PORT || 5173);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".pdf": "application/pdf" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) {
      const name = url.pathname.slice(5).replace(/[^a-z]/g, "");
      const file = path.join(root, "api", `${name}.js`);
      if (!name || name.startsWith("_") || !fs.existsSync(file)) { res.statusCode = 404; return res.end("not found"); }
      const mod = await import(pathToFileURL(file).href);
      return await mod.default(req, res);
    }
    let p = url.pathname === "/" ? path.join(root, "index.html") : path.join(root, decodeURIComponent(url.pathname));
    if (!p.startsWith(root)) { res.statusCode = 403; return res.end("forbidden"); }
    fs.readFile(p, (err, data) => {
      if (err) { res.statusCode = 404; return res.end("not found"); }
      res.setHeader("Content-Type", types[path.extname(p)] || "application/octet-stream");
      res.end(data);
    });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) { res.statusCode = 500; res.end("server error"); }
  }
}).listen(port, () => console.log(`LeaseLens dev server on http://localhost:${port}`));
