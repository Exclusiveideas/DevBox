import { mkdirSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { keptDays } from "../room/change.ts";
import { isChange, isHere, isResult, isRoom, isSite } from "../room/check.ts";
import type { ToServer } from "../room/message.ts";
import { Copies, copyDays } from "./copies.ts";
import { Input } from "./input.ts";
import { pages } from "./pages.ts";
import { Replays } from "./replays.ts";
import { Reports } from "./reports.ts";
import { Rooms } from "./rooms.ts";
import { Store } from "./store.ts";

const { env } = process;
const folder = env.DATA ?? env.STORAGE_DIR ?? "data";
const most = { rooms: 3000, newPerHour: 30, perVisitor: 24, messagesPerSecond: 60 };
const log = (what: string, more: object = {}) => console.log(JSON.stringify({ at: new Date(), what, ...more }));

/** Behind my front door, the visitor's address is the last one it added. */
function visitor(req: IncomingMessage) {
  const near = req.socket.remoteAddress ?? "";
  const inside = /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$/.test(near);
  const passed = String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)?.trim();
  return inside && passed ? passed : near;
}

mkdirSync(folder, { recursive: true });
const store = new Store(join(folder, "devbox.db"));
const rooms = new Rooms(store);
const copies = new Copies(store);
const replays = new Replays(store);
const reports = new Reports(store, rooms, env.REPORTS_KEY, visitor);
const input = new Input();
const page = pages(join(import.meta.dirname, "../web/dist"));
const http = createServer((req, res) => {
  const from = visitor(req);
  if (req.url?.startsWith("/api/")) return void reports.answer(req, res);
  if (!input.answer(req, res, from) && !copies.answer(req, res, from) && !replays.answer(req, res, from)) page(req, res);
});
const live = new WebSocketServer({
  noServer: true, maxPayload: 1_000_000,
  perMessageDeflate: { threshold: 20_000, serverNoContextTakeover: true, clientNoContextTakeover: true },
});

const connections = new Map<string, number>();
let made = new Map<string, number>(); // new rooms by each visitor this hour

http.on("upgrade", (req, socket, head) => {
  const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.on("error", () => {});
  const url = new URL(req.url ?? "/", "http://x");
  const name = url.pathname.replace(/^\/live\//, "");
  const site = url.searchParams.get("site");
  const after = Number(url.searchParams.get("after") ?? 0);
  if (!isRoom(name) || !isSite(site) || site === "server" || !Number.isSafeInteger(after) || after < 0) return refuse("400 Bad Request");
  if (req.headers.origin && req.headers.origin.replace(/^https?:\/\//, "") !== req.headers.host) return refuse("403 Forbidden");
  const from = visitor(req);
  if ((connections.get(from) ?? 0) >= most.perVisitor) return refuse("429 Too Many Requests");
  const removed = store.removed(name);
  const fresh = !removed && !store.has(name) && !rooms.open.has(name);
  // Only the person who starts a room may make it. For anyone else, the link is wrong or old.
  const gone = removed || (fresh && url.searchParams.get("new") !== "1");
  if (fresh && !gone) {
    const already = made.get(from) ?? 0;
    if (already >= most.newPerHour || store.countRooms() >= most.rooms) return refuse("429 Too Many Requests");
    made.set(from, already + 1);
  }
  live.handleUpgrade(req, socket, head, (ws) => {
    connections.set(from, (connections.get(from) ?? 0) + 1);
    ws.on("close", () => {
      const left = connections.get(from)! - 1;
      if (left) connections.set(from, left);
      else connections.delete(from);
    });
    ws.on("error", () => {}); // a close always follows
    if (gone) return ws.close(4003, "gone");
    const person = rooms.enter(name, site, ws, after);
    if (!person) return ws.close(4001, "full");
    ws.on("close", () => rooms.leave(name, person));

    let allowed = most.messagesPerSecond * 3;
    let checked = Date.now();
    ws.on("message", (data) => {
      const now = Date.now();
      allowed = Math.min(most.messagesPerSecond * 3, allowed + ((now - checked) / 1000) * most.messagesPerSecond) - 1;
      checked = now;
      if (allowed < 0) return ws.close(1008, "too fast");
      let message: ToServer;
      try {
        message = JSON.parse(String(data)) as ToServer;
      } catch {
        return ws.close(1008, "not a message");
      }
      if (message && "changes" in message) {
        if (!Array.isArray(message.changes) || !message.changes.every(isChange)) return ws.close(1008, "not a change");
        rooms.arrive(name, person, message.changes);
      } else if (message && "here" in message && isHere(message.here)) rooms.here(name, person, message.here);
      else if (message && "result" in message && (message.result === null || isResult(message.result))) rooms.result(name, person, message.result);
      else ws.close(1008, "not a message");
    });
  });
});

// Phones drop off without saying so. Whoever misses a ping is gone.
const silent = new WeakSet<object>();
setInterval(() => {
  for (const ws of live.clients) {
    if (silent.has(ws)) ws.terminate();
    else {
      silent.add(ws);
      ws.once("pong", () => silent.delete(ws));
      ws.ping();
    }
  }
}, 15_000).unref();

setInterval(() => {
  try {
    rooms.save();
  } catch (error) {
    log("could not save", { error: String(error) });
  }
}, 15);

const day = 86_400_000;
const tidy = () => {
  made = new Map();
  copies.forget();
  replays.forget();
  reports.forget();
  // A reported project stays until I have looked at it, or this long.
  store.dropOldReports(Date.now() - 30 * day);
  store.dropCopies(Date.now() - copyDays * day);
  const gone = store.dropQuiet(Date.now() - keptDays * day, new Set([...rooms.open, ...store.reports().map(({ name }) => name)]));
  if (gone) log("deleted quiet rooms", { gone });
};
tidy();
setInterval(tidy, 3_600_000).unref();

const port = Number(env.PORT ?? 3000);
http.listen(port, () => log("ready", { port, folder }));

for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    log("stopping");
    input.close(); // programs that wait for a line ask the new version again
    http.close();
    rooms.close();
    setTimeout(() => process.exit(0), 300);
  });
