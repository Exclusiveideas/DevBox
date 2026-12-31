import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { RequestListener } from "node:http";
import { extname, join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".woff": "font/woff", ".webp": "image/webp", ".png": "image/png", ".txt": "text/plain", ".wasm": "application/wasm",
  ".json": "application/json", ".zip": "application/zip",
};

const everywhere = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
/** Only a small, embedded DevBox can be inside another page. It has none of the visitor's projects in it. */
const embedded = /^\/e\/[a-z0-9]{16}$/;
const app = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://cdn.jsdelivr.net/pyodide/ https://api.github.com https://raw.githubusercontent.com; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
// Programs run in these two pages. The sandbox takes their address away, even when someone
// opens one by itself, so a program can never read what DevBox saved in the browser. They may
// be inside other pages, because an embedded DevBox is.
const boxes: Record<string, object> = {
  "/box.html": { "Content-Security-Policy": "sandbox allow-scripts" },
  "/page.html": { "Content-Security-Policy": "sandbox allow-scripts allow-modals allow-forms allow-popups allow-pointer-lock allow-downloads" },
};

type File = { type: string; body: Buffer; gzip: Buffer | null; brotli: Buffer | null };

/** The built pages, kept in memory. */
export function pages(folder: string): RequestListener {
  const files = new Map<string, File>();
  const read = (at: string) => {
    for (const name of readdirSync(join(folder, at))) {
      const path = join(at, name);
      if (statSync(join(folder, path)).isDirectory()) {
        read(path);
        continue;
      }
      const body = readFileSync(join(folder, path));
      const type = types[extname(name)] ?? "application/octet-stream";
      const packed = /woff|webp|png|zip/.test(type);
      files.set(path, {
        type, body,
        gzip: packed ? null : gzipSync(body),
        brotli: packed ? null : brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: body.length > 1e6 ? 5 : 9 } }),
      });
    }
  };
  // Tests of the rooms run before the pages are built.
  if (existsSync(folder)) read("/");

  return (req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    if (path === "/healthz") return void res.end("ok");
    if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405, everywhere).end();
    const file = files.get(path === "/" || path === "/reports" || path === "/how" || embedded.test(path) || /^\/g\/[^/]+\/[^/]+(\/tree\/.+)?$/.test(path) || /^\/[rcw]\/[a-z0-9]{16}$/.test(path) ? "/index.html" : path);
    if (!file) return void res.writeHead(404, { "Content-Type": "text/plain", ...everywhere }).end("There's nothing at this address.\n");
    const takes = String(req.headers["accept-encoding"]);
    const how = file.brotli && /\bbr\b/.test(takes) ? "br" : file.gzip && /\bgzip\b/.test(takes) ? "gzip" : null;
    const body = how === "br" ? file.brotli! : how ? file.gzip! : file.body;
    res.writeHead(200, {
      "Content-Type": file.type,
      "Content-Length": body.length,
      "Cache-Control": /^\/(assets|python)\//.test(path) ? "public, max-age=31536000, immutable" : "no-cache",
      Vary: "Accept-Encoding",
      ...(how ? { "Content-Encoding": how } : {}),
      // A sandboxed page counts as another site, so its scripts need this to load.
      ...(/^\/(assets|python)\//.test(path) ? { "Access-Control-Allow-Origin": "*" } : {}),
      ...everywhere,
      ...(boxes[path] ?? (embedded.test(path) ? { "Content-Security-Policy": app["Content-Security-Policy"].replace("frame-ancestors 'none'", "frame-ancestors *") } : app)),
    });
    res.end(req.method === "HEAD" ? undefined : body);
  };
}
