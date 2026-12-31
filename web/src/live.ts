import { limits, type Change } from "../../room/change.ts";
import type { Here, Result, ToBrowser, ToServer } from "../../room/message.ts";
import { Room } from "../../room/room.ts";

export type Status = "opening" | "online" | "offline" | "full" | "gone";

/** Every change of a room, kept in this browser, so that it opens without the internet. */
export type Logged = { change: Change; sent: boolean };
export interface Log {
  load(): Promise<{ changes: Logged[]; upTo: number }>;
  add(entries: Logged[], upTo?: number): void;
  clear(): void;
}

const newSite = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join("");
const inOrder = (a: Logged, b: Logged) => a.change.time - b.change.time || (a.change.site < b.change.site ? -1 : a.change.site > b.change.site ? 1 : a.change.count - b.change.count);

/**
 * A room that keeps itself in step with the server. Changes count at once, and each one is
 * kept in this browser until the server says it's on disk.
 */
export class LiveRoom {
  room = new Room(newSite());
  status: Status = "opening";
  /** Whether we have the project, from the server or from an earlier visit. */
  loaded = false;
  people: string[] = [];
  readonly doing = new Map<string, Here>();
  /** What the others' last runs printed. */
  readonly results = new Map<string, Result>();

  /** The person's own changes couldn't be kept. What they see now is what they had. */
  onRefused: (why: string) => void = () => {};
  /** The room starts again from what the server has, in `room`. */
  onRestart: () => void = () => {};
  /** Someone's changes, or anything about the connection. */
  onChange: () => void = () => {};
  onHere: () => void = () => {};

  private url: string;
  private name: string;
  private log: Log;
  /** This browser made the room, so the server may not know it yet. */
  private fresh: boolean;
  private unsent: Change[] = [];
  /** How many of those are on their way. */
  private going = 0;
  private upTo = 0;
  private bytes = 0;
  private socket: WebSocket | null = null;
  private tries = 0;
  private again: ReturnType<typeof setTimeout> | undefined;
  private soon: ReturnType<typeof setTimeout> | undefined;
  /** Runs while we wait to hear that something was saved. */
  private late: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private mine: Here = { file: null, from: null, to: null };
  private result: Result | null = null;
  readonly opened: Promise<void>;

  /** `url` is the room's address without the rest, such as wss://host/live/abc. */
  constructor(url: string, name: string, log: Log, fresh: boolean) {
    this.url = url;
    this.name = name;
    this.log = log;
    this.fresh = fresh;
    this.listen();
    this.loaded = fresh;
    if (fresh) this.connect();
    this.opened = fresh ? Promise.resolve() : this.open();
  }

  /** Reads what this browser has, then connects. */
  private async open() {
    const { changes, upTo } = await this.log.load().catch(() => ({ changes: [], upTo: 0 }));
    if (this.closed) return;
    for (const { change, sent } of changes.sort(inOrder)) {
      if (this.room.knows(change) || !this.room.ready(change)) continue;
      this.room.apply(change);
      this.bytes += JSON.stringify(change).length;
      if (!sent) this.unsent.push(change);
    }
    this.upTo = upTo;
    this.loaded = changes.length > 0;
    // Made here, and closed before the server heard of it.
    this.fresh = this.loaded && upTo === 0;
    if (this.loaded) this.onRestart();
    this.connect();
  }

  private listen() {
    this.room.onChange = (change) => {
      this.unsent.push(change);
      this.bytes += JSON.stringify(change).length;
      this.log.add([{ change, sent: false }]);
      this.hurryUp();
    };
  }

  get site() {
    return this.room.site;
  }
  get waiting() {
    return this.unsent.length;
  }
  /** There's no space for more. The server takes a little extra, for people who were offline and couldn't know. */
  get full() {
    return this.bytes > limits.room;
  }

  rename(name: string) {
    this.name = name;
    if (this.status === "online") this.room.who(name);
  }

  private connect() {
    clearTimeout(this.again);
    if (this.closed) return;
    const socket = new WebSocket(`${this.url}?site=${this.site}&after=${this.upTo}${this.fresh ? "&new=1" : ""}`);
    this.socket = socket;
    socket.onmessage = (event) => {
      if (this.socket === socket) this.hear(JSON.parse(String(event.data)) as ToBrowser);
    };
    socket.onclose = (event) => {
      if (this.socket === socket) this.lost(event.code);
    };
  }

  private lost(code: number) {
    clearTimeout(this.late);
    this.late = undefined;
    this.socket = null;
    this.people = [];
    this.doing.clear();
    this.results.clear();
    this.going = 0;
    if (code === 4003) {
      this.status = "gone";
      this.close();
      return this.onChange();
    }
    this.status = code === 4001 ? "full" : "offline";
    // Wait longer each time, and not all at the same moment.
    const wait = Math.min(8000, 250 * 2 ** this.tries++) * (0.5 + Math.random());
    this.again = setTimeout(() => this.connect(), code === 4001 ? 10_000 : wait);
    this.onChange();
  }

  /** The connection can die without a word. Let go of it, and start another. */
  drop = () => {
    const { socket } = this;
    if (!socket) return;
    this.lost(1006);
    socket.close();
  };

  /** Try now instead of waiting, for example when the internet comes back. */
  hurry = () => {
    if (this.socket || this.closed || !this.loaded) return;
    this.tries = 0;
    this.connect();
  };

  close() {
    this.closed = true;
    clearTimeout(this.again);
    clearTimeout(this.soon);
    clearTimeout(this.late);
    this.socket?.close();
    this.socket = null;
  }

  // Sending

  here(here: Here) {
    this.mine = here;
    this.hurryUp(true);
  }

  /** Shows the others what a run printed here. */
  show(result: Result | null) {
    this.result = result;
    this.send({ result });
  }

  private news = false;
  /** What's typed within a moment goes together. */
  private hurryUp(here = false) {
    this.news ||= here;
    this.soon ??= setTimeout(() => {
      this.soon = undefined;
      this.sendChanges();
      if (this.news) this.send({ here: this.mine });
      this.news = false;
    }, 40);
  }

  private send(message: ToServer) {
    if (this.status === "online" && this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  /** In parts, because a long time offline can add up to more than one message holds. */
  private sendChanges() {
    if (this.status !== "online") return;
    let part: Change[] = [];
    let length = 0;
    for (const change of this.unsent.slice(this.going)) {
      part.push(change);
      length += JSON.stringify(change).length;
      if (length < 200_000) continue;
      this.send({ changes: part });
      part = [];
      length = 0;
    }
    if (part.length) this.send({ changes: part });
    this.going = this.unsent.length;
    if (this.going) this.late ??= setTimeout(this.drop, 12_000);
  }

  // Hearing

  private hear(message: ToBrowser) {
    if ("changes" in message) {
      const fresh: Logged[] = [];
      for (const change of message.changes) {
        if (!this.room.knows(change)) this.bytes += JSON.stringify(change).length;
        this.room.apply(change);
        fresh.push({ change, sent: true });
      }
      this.upTo = message.upTo;
      this.log.add(fresh, this.upTo);
      if (message.ready) this.ready();
    } else if ("saved" in message) {
      clearTimeout(this.late);
      this.late = undefined;
      const saved = this.unsent.filter((change) => change.count <= (message.saved[change.site] ?? 0));
      const done = new Set(saved);
      this.going -= this.unsent.slice(0, this.going).filter((change) => done.has(change)).length;
      this.unsent = this.unsent.filter((change) => !done.has(change));
      this.log.add(saved.map((change) => ({ change, sent: true })));
      if (this.going) this.late = setTimeout(this.drop, 12_000);
    } else if ("refused" in message) {
      clearTimeout(this.late);
      this.late = undefined;
      this.onRefused(message.refused);
      const { socket } = this;
      this.socket = null;
      socket?.close();
      this.log.clear();
      this.room = new Room(newSite());
      this.unsent = [];
      this.going = this.upTo = this.bytes = 0;
      this.loaded = false;
      this.listen();
      this.status = "opening";
      this.connect();
    } else if ("people" in message) {
      // Someone new doesn't know what we're doing yet.
      if (message.people.some((site) => !this.people.includes(site))) this.hurryUp(true);
      this.people = message.people;
      for (const site of this.doing.keys()) if (!message.people.includes(site)) this.doing.delete(site);
      for (const site of this.results.keys()) if (!message.people.includes(site)) this.results.delete(site);
    } else if ("result" in message) {
      if (message.result) this.results.set(message.site, message.result);
      else this.results.delete(message.site);
    } else {
      this.doing.set(message.site, message.here);
      return this.onHere();
    }
    this.onChange();
  }

  private ready() {
    this.status = "online";
    this.fresh = false;
    this.tries = 0;
    this.going = 0;
    if (!this.loaded) {
      this.loaded = true;
      this.onRestart();
    }
    if (this.room.nameOf(this.site) !== this.name) this.room.who(this.name);
    if (this.result) this.send({ result: this.result });
    this.hurryUp(true);
  }
}
