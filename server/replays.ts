import type { IncomingMessage, ServerResponse } from "node:http";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { newName } from "./copies.ts";
import type { Store } from "./store.ts";

const pack = promisify(gzip);
const most = { perHour: 120 };

/** Lets people watch how a room was written. The link to watch is another one than the link to write. */
export class Replays {
  private asked = new Map<string, number>();
  private store: Store;
  constructor(store: Store) {
    this.store = store;
  }

  forget() {
    this.asked.clear();
  }

  /** Answers requests about replays, and leaves the rest. */
  answer(req: IncomingMessage, res: ServerResponse, from: string): boolean {
    const found = /^\/replays\/(of\/)?([a-z0-9]{16})$/.exec(req.url ?? "");
    if (!found) return false;
    const [, of, name] = found;
    const end = (status: number, body: string | Uint8Array = "", more = {}) =>
      void res.writeHead(status, { "Content-Type": "text/plain", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...more }).end(body);
    const already = this.asked.get(from) ?? 0;
    if (already >= most.perHour) return end(429), true;
    this.asked.set(from, already + 1);
    if (of) {
      // Whoever knows a room's name can already read it.
      if (req.method !== "POST") return end(405), true;
      return this.store.has(name!) ? end(200, this.store.replayOf(name!, newName())) : end(404), true;
    }
    if (req.method !== "GET") return end(405), true;
    const room = this.store.replay(name!);
    if (!room || !this.store.has(room)) return end(404), true;
    void pack(this.store.history(room)).then((body) => end(200, body, { "Content-Type": "application/json", "Content-Encoding": "gzip" }), () => end(500));
    return true;
  }
}
