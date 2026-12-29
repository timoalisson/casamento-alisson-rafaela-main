// Demonstração: mesmas rotas do servidor real, com dados de exemplo em memória e sem login.
// Não publicar. Uso: node demo/server.mjs
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "./api.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const photos = new Map();
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };

createServer(async (req, res) => {
  const send = (status, data) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(status === 204 ? "" : JSON.stringify(data)); };
  try {
    const path = new URL(req.url, "http://localhost").pathname;
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const body = req.headers["content-type"] === "application/json" && raw.length ? JSON.parse(raw) : raw;
    if (path.startsWith("/api/")) {
      const { status, data } = await handle({ method: req.method, path, body }, photo => {
        const url = `/fotos/${randomUUID()}`;
        photos.set(url, [req.headers["content-type"], photo]);
        return url;
      });
      return send(status, data);
    }
    if (photos.has(path)) { const [type, data] = photos.get(path); res.writeHead(200, { "Content-Type": type }); return res.end(data); }
    const file = path === "/" ? "/index.html" : path === "/painel" ? "/painel.html" : normalize(path);
    const data = await readFile(join(root, "public", file));
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" }); res.end(data);
  } catch (error) { if (error.code !== "ENOENT") console.error(error); send(error.code === "ENOENT" ? 404 : 500, { error: "Falha na demonstração." }); }
}).listen(8125, "127.0.0.1", () => console.log("Demonstração em http://localhost:8125 e http://localhost:8125/painel"));
