import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { Input } from "./input.ts";
import { pages } from "./pages.ts";

const log = (what: string, more: object = {}) => console.log(JSON.stringify({ at: new Date(), what, ...more }));

/** Behind my front door, the visitor's address is the last one it added. */
function visitor(req: IncomingMessage) {
  const near = req.socket.remoteAddress ?? "";
  const inside = /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$/.test(near);
  const passed = String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)?.trim();
  return inside && passed ? passed : near;
}

const input = new Input();
const page = pages(join(import.meta.dirname, "../web/dist"));
const http = createServer((req, res) => {
  if (!input.answer(req, res, visitor(req))) page(req, res);
});

const port = Number(process.env.PORT ?? 3000);
http.listen(port, () => log("ready", { port }));

for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    log("stopping");
    input.close(); // programs that wait for a line ask the new version again
    http.close();
    setTimeout(() => process.exit(0), 300);
  });
