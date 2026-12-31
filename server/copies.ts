import type { IncomingMessage, ServerResponse } from "node:http";
import { randomInt } from "node:crypto";
import { mostBytes } from "./rooms.ts";
import type { Store } from "./store.ts";

// A copy is a zip file under a name nobody can guess. The server never opens it: the
// browser that made it packed it, and the one that opens it checks it.

export const copyDays = 90;
const most = { bytes: 6_000_000, perHour: 30 };

export const newName = () => Array.from({ length: 16 }, () => randomInt(36).toString(36)).join("");

export class Copies {
  private made = new Map<string, number>();
  private store: Store;
  constructor(store: Store) {
    this.store = store;
  }

  forget() {
    this.made.clear();
  }

  /** Answers requests about copies, and leaves the rest. */
  answer(req: IncomingMessage, res: ServerResponse, from: string): boolean {
    const name = /^\/copies(?:\/([a-z0-9]{16}))?$/.exec(req.url ?? "");
    if (!name) return false;
    const end = (status: number, body: string | Uint8Array = "", type = "text/plain") =>
      void res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" }).end(body);
    if (name[1]) {
      if (req.method !== "GET") return end(405), true;
      const body = this.store.copy(name[1]);
      return body ? end(200, body, "application/zip") : end(404), true;
    }
    if (req.method !== "POST") return end(405), true;
    if (req.headers["content-type"] !== "application/zip") return end(415), true;
    const already = this.made.get(from) ?? 0;
    if (already >= most.perHour) return end(429), true;
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (part: Buffer) => {
      size += part.length;
      if (size <= most.bytes) parts.push(part);
      else if (!res.headersSent) end(413);
    });
    req.on("end", () => {
      if (res.headersSent) return;
      const body = Buffer.concat(parts);
      if (body.length < 22 || body.readUInt32LE(0) !== 0x04034b50) return end(400);
      if (this.store.bytes() > mostBytes) return end(507);
      const made = newName();
      this.store.keepCopy(made, body);
      this.made.set(from, already + 1);
      end(201, made);
    });
    return true;
  }
}
