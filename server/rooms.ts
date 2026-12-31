import type { WebSocket } from "ws";
import { limits, serverLimits, type Change } from "../room/change.ts";
import type { Here, Result, ToBrowser } from "../room/message.ts";
import { Room } from "../room/room.ts";
import type { Store } from "./store.ts";

/** For everything together. The server's disk is shared with my other projects. */
export const mostBytes = 1_500_000_000;

type Person = {
  site: string;
  socket: WebSocket;
  /** What their last run printed, for people who come later. */
  result: Result | null;
};

/** A room that someone is in. */
type Open = { room: Room; bytes: number; people: Set<Person> };

type Arrived = { name: string; from: Person; changes: Change[] };

const send = (to: Person, message: ToBrowser) => sendText(to, JSON.stringify(message));
const sendText = (to: Person, text: string) => {
  if (to.socket.readyState === to.socket.OPEN) to.socket.send(text);
};

export class Rooms {
  private rooms = new Map<string, Open>();
  private arrived: Arrived[] = [];
  private upTo: number;
  private version: number;
  private store: Store;

  constructor(store: Store) {
    this.store = store;
    this.version = store.version();
    this.upTo = store.last();
  }

  get open() {
    return new Set(this.rooms.keys());
  }

  // People

  /** Gives someone everything after `after`, and tells the others they came. Null if the room is full. */
  enter(name: string, site: string, socket: WebSocket, after: number): Person | null {
    // Another version of the server may have told this person that something is saved a
    // moment ago. Without it, what they still hold wouldn't fit.
    this.share();
    const open = this.rooms.get(name) ?? this.load(name);
    // A phone that lost its signal can come back before we notice that it left.
    for (const old of open.people) if (old.site === site) this.leave(name, old, 4000);
    if (open.people.size >= limits.people) return null;
    const person: Person = { site, socket, result: null };
    // In parts, because one huge message would hold up everyone else's.
    let part: string[] = [];
    let length = 0;
    let upTo = after;
    const flush = () => {
      if (part.length) sendText(person, `{"changes":[${part.join()}],"upTo":${upTo}}`);
      part = [];
      length = 0;
    };
    for (const row of this.store.room(name, after)) {
      if (row.n > this.upTo) break;
      part.push(row.body);
      length += row.body.length;
      upTo = row.n;
      if (length > 200_000) flush();
    }
    flush();
    send(person, { changes: [], upTo: this.upTo, ready: true });
    for (const other of open.people) if (other.result) send(person, { site: other.site, result: other.result });
    open.people.add(person);
    this.tellWhoIsHere(open);
    return person;
  }

  leave(name: string, person: Person, code?: number) {
    const open = this.rooms.get(name);
    if (code) person.socket.close(code);
    if (!open?.people.delete(person)) return;
    if (open.people.size) this.tellWhoIsHere(open);
    else this.rooms.delete(name);
  }

  /** Takes a room down for good, and tells whoever is there. */
  remove(name: string) {
    this.store.remove(name);
    for (const person of this.rooms.get(name)?.people ?? []) this.leave(name, person, 4003);
    this.rooms.delete(name);
  }

  here(name: string, person: Person, here: Here) {
    const text = JSON.stringify({ site: person.site, here } satisfies ToBrowser);
    for (const other of this.rooms.get(name)?.people ?? []) if (other !== person) sendText(other, text);
  }

  result(name: string, person: Person, result: Result | null) {
    person.result = result;
    const text = JSON.stringify({ site: person.site, result } satisfies ToBrowser);
    for (const other of this.rooms.get(name)?.people ?? []) if (other !== person) sendText(other, text);
  }

  private tellWhoIsHere(open: Open) {
    const people = [...open.people].map((person) => person.site);
    for (const person of open.people) send(person, { people });
  }

  private load(name: string): Open {
    const open: Open = { room: new Room("server"), bytes: 0, people: new Set() };
    for (const row of this.store.room(name)) this.take(open, row.body);
    this.rooms.set(name, open);
    return open;
  }

  private take(open: Open, body: string) {
    const change = JSON.parse(body) as Change;
    if (open.room.knows(change)) return;
    open.room.apply(change);
    open.bytes += body.length;
  }

  // Changes

  arrive(name: string, from: Person, changes: Change[]) {
    this.arrived.push({ name, from, changes });
  }

  /** Saves everything that arrived since last time, then shares it. Nobody hears about a change before it's on disk. */
  save() {
    const arrived = this.arrived;
    this.arrived = [];
    if (arrived.length) this.write(arrived);
    // This also finds what another version of the server saved.
    const version = this.store.version();
    if (arrived.length || version !== this.version) this.share();
    this.version = version;
  }

  private write(arrived: Arrived[]) {
    const saved = new Map<Person, Record<string, number>>();
    const refused = new Map<Person, string>();
    const full = this.store.bytes() > mostBytes;
    try {
      this.store.together(() => {
        this.catchUp();
        for (const { name, from, changes } of arrived) {
          const open = this.rooms.get(name);
          if (!open?.people.has(from)) continue; // they'll send it again
          for (const change of changes) {
            if (refused.has(from)) break;
            if (!open.room.knows(change)) {
              const body = JSON.stringify(change);
              const no = full ? "There is no room left on this server." : whyNot(open, change, body);
              if (no) {
                refused.set(from, no);
                break;
              }
              this.store.add(name, change, body);
              open.room.apply(change);
              open.bytes += body.length;
            }
            const mine = saved.get(from) ?? {};
            mine[change.site] = open.room.have[change.site]!;
            saved.set(from, mine);
          }
        }
      });
    } catch (error) {
      // The rooms in memory now hold changes that aren't on disk, so drop them.
      // Browsers still have their changes. They reconnect and send them again.
      for (const [name, open] of this.rooms) for (const person of open.people) this.leave(name, person, 1012);
      this.rooms.clear();
      throw error;
    }
    for (const [person, counts] of saved) send(person, { saved: counts });
    for (const [person, reason] of refused) send(person, { refused: reason });
  }

  /** Applies what others saved, so that new changes are checked against everything. */
  private catchUp() {
    for (const row of this.store.after(this.upTo)) {
      const open = this.rooms.get(row.room);
      if (open) this.take(open, row.body);
    }
  }

  private share() {
    const news = new Map<string, string[]>();
    for (const row of this.store.after(this.upTo)) {
      this.upTo = row.n;
      const open = this.rooms.get(row.room);
      if (!open) continue;
      this.take(open, row.body);
      news.set(row.room, [...(news.get(row.room) ?? []), row.body]);
    }
    for (const [name, bodies] of news) {
      const text = `{"changes":[${bodies.join()}],"upTo":${this.upTo}}`;
      for (const person of this.rooms.get(name)!.people) sendText(person, text);
    }
  }

  /** Sends everyone away. They reconnect, to the new version if there is one. */
  close() {
    this.save();
    for (const [name, open] of this.rooms) for (const person of open.people) this.leave(name, person, 1012);
  }
}

/** Why a change can't go in this room, or null if it can. */
function whyNot({ room, bytes }: Open, change: Change, body: string): string | null {
  if (!room.ready(change)) return "Some of your changes were missing.";
  // Otherwise one change could claim to be later than everything still to come.
  if (change.time > room.now + 100_000) return "That change came from the future.";
  if (bytes + body.length > serverLimits.room) return "This room is full.";
  if (change.t === "file" && room.size >= serverLimits.files) return "This room has too many files.";
  if (change.t === "type" && room.file(change.on)!.text.length + change.text.length > serverLimits.text) return "That file is too long for a room.";
  return null;
}
