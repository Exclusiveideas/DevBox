import type { IncomingMessage, ServerResponse } from "node:http";

// A running program stands still until the visitor types a line. It asks for the line here,
// the page sends it here, and it's forgotten as soon as it's handed over.

const most = { waiting: 2000, perVisitor: 40, line: 10_000 };
const patience = Number(process.env.PATIENCE ?? 25_000); // then the program asks again, so nothing on the way gives up
const kept = 60_000; // how long a line waits for a program that is between two requests

type Place = { from: string; res: ServerResponse | null; line: string | null; timer: NodeJS.Timeout };

export class Input {
  private places = new Map<string, Place>();
  private visitors = new Map<string, number>();

  /** Answers requests to /input/<name>. Returns false for every other address. */
  answer(req: IncomingMessage, res: ServerResponse, from: string): boolean {
    const name = /^\/input\/([0-9-]{8,60})$/.exec(req.url ?? "")?.[1];
    if (!name) return false;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET") this.wait(name, res, from);
    else if (req.method === "POST") this.send(name, req, res, from);
    else res.writeHead(405).end();
    return true;
  }

  close() {
    for (const { res } of this.places.values()) res?.writeHead(204).end();
  }

  private wait(name: string, res: ServerResponse, from: string) {
    const place = this.places.get(name);
    if (place?.line != null) {
      this.leave(name);
      return void res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(place.line);
    }
    if (place) this.leave(name, true);
    const timer = setTimeout(() => this.leave(name, true), patience);
    if (!this.enter(name, { from, res, line: null, timer })) return void res.writeHead(429).end();
    res.on("close", () => {
      if (this.places.get(name)?.res === res) this.leave(name);
    });
  }

  private send(name: string, req: IncomingMessage, res: ServerResponse, from: string) {
    let line = "";
    req.setEncoding("utf8");
    req.on("data", (part: string) => {
      line += part;
      if (line.length > most.line) req.destroy();
    });
    req.on("end", () => {
      const place = this.places.get(name);
      if (place?.res) {
        this.leave(name);
        place.res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(line);
      } else if (!place) {
        const timer = setTimeout(() => this.leave(name), kept);
        if (!this.enter(name, { from, res: null, line, timer })) return void res.writeHead(429).end();
      }
      res.writeHead(204).end();
    });
    req.on("error", () => {});
  }

  private enter(name: string, place: Place): boolean {
    const already = this.visitors.get(place.from) ?? 0;
    if (this.places.size >= most.waiting || already >= most.perVisitor) {
      clearTimeout(place.timer);
      return false;
    }
    place.timer.unref();
    this.visitors.set(place.from, already + 1);
    this.places.set(name, place);
    return true;
  }

  private leave(name: string, tellIt = false) {
    const place = this.places.get(name);
    if (!place) return;
    this.places.delete(name);
    clearTimeout(place.timer);
    const left = this.visitors.get(place.from)! - 1;
    if (left) this.visitors.set(place.from, left);
    else this.visitors.delete(place.from);
    if (tellIt) place.res?.writeHead(204).end();
  }
}
