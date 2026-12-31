import type { Content } from "../../project/files.ts";
import type { Log, Logged } from "./live.ts";
import { Versions } from "./versions.ts";

// Everything is kept in this browser, in IndexedDB: one record for each project,
// and one for each file, so typing in one file never rewrites another. A project that
// people share is kept as its changes instead, so it opens and works without the internet.

export type About = {
  id: string; name: string; made: number; opened: number; tabs: string[]; active: string | null;
  /** The room this project is in, if people share it. */
  room?: string;
  /** The link it was copied from. */
  copy?: string;
  /** Someone else made it, and it hasn't been run here yet. Nothing in it starts by itself. */
  strange?: boolean;
};
type Kept = { project: string; path: string; content: Content };
type KeptChange = Logged & { room: string; site: string; count: number };
type Write =
  | { store: "projects"; key: string; value: About | null }
  | { store: "files"; key: [string, string]; value: Kept | null }
  | { store: "changes"; key: [string, string, number] | IDBKeyRange; value: KeptChange | null }
  | { store: "rooms"; key: string; value: { room: string; upTo: number } | null };
const stores = ["projects", "files", "changes", "rooms"] as const;

const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((done, fail) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });

const all = (room: string) => IDBKeyRange.bound([room], [room, []]);

export class Keep {
  private db: Promise<IDBDatabase>;
  private waiting = new Map<string, Write>();
  private busy = false;
  private idle: (() => void)[] = [];
  /** Null while all is well, or the reason why the browser can't save. */
  problem: string | null = null;
  onChange = () => {};
  readonly versions: Versions;

  constructor(factory: IDBFactory = indexedDB, name = "devbox") {
    this.versions = new Versions(factory, `${name} versions`);
    this.db = new Promise((done, fail) => {
      const request = factory.open(name, 2);
      request.onupgradeneeded = ({ oldVersion }) => {
        if (oldVersion < 1) {
          request.result.createObjectStore("projects", { keyPath: "id" });
          request.result.createObjectStore("files", { keyPath: ["project", "path"] });
        }
        request.result.createObjectStore("changes", { keyPath: ["room", "site", "count"] });
        request.result.createObjectStore("rooms", { keyPath: "room" });
      };
      request.onsuccess = () => {
        // A newer version of DevBox in another tab may need to change the tables.
        request.result.onversionchange = () => request.result.close();
        done(request.result);
      };
      request.onerror = () => fail(request.error);
    });
    this.db.catch(() => {});
  }

  get saved() {
    return !this.busy && this.waiting.size === 0;
  }

  async projects(): Promise<About[]> {
    const all = await wait<About[]>((await this.db).transaction("projects").objectStore("projects").getAll());
    return all.sort((a, b) => b.opened - a.opened);
  }

  async files(project: string): Promise<Map<string, Content>> {
    const range = IDBKeyRange.bound([project], [project, []]);
    const kept = await wait<Kept[]>((await this.db).transaction("files").objectStore("files").getAll(range));
    return new Map(kept.map(({ path, content }) => [path, content]));
  }

  about(value: About) {
    this.put(`p ${value.id}`, { store: "projects", key: value.id, value: structuredClone(value) });
  }

  file(project: string, path: string, content: Content | null) {
    this.put(`f ${project} ${path}`, { store: "files", key: [project, path], value: content === null ? null : { project, path, content } });
  }

  async forget(project: string) {
    await this.settled();
    for (const path of (await this.files(project)).keys()) this.file(project, path, null);
    this.put(`p ${project}`, { store: "projects", key: project, value: null });
    await this.settled();
    await this.versions.forget(project).catch(() => {});
  }

  /** Where a shared project keeps its changes. */
  log(room: string): Log {
    return {
      load: async () => {
        await this.settled();
        const read = (await this.db).transaction(["changes", "rooms"]);
        const [changes, about] = await Promise.all([
          wait<KeptChange[]>(read.objectStore("changes").getAll(all(room))),
          wait<{ upTo: number } | undefined>(read.objectStore("rooms").get(room)),
        ]);
        return { changes: changes.map(({ change, sent }) => ({ change, sent })), upTo: about?.upTo ?? 0 };
      },
      add: (entries, upTo) => {
        for (const { change, sent } of entries) {
          const { site, count } = change;
          this.put(`c ${room} ${site} ${count}`, { store: "changes", key: [room, site, count], value: { room, site, count, change, sent } });
        }
        if (upTo !== undefined) this.put(`r ${room}`, { store: "rooms", key: room, value: { room, upTo } });
      },
      clear: () => {
        for (const name of this.waiting.keys()) if (name.startsWith(`c ${room} `)) this.waiting.delete(name);
        this.put(`x ${room}`, { store: "changes", key: all(room), value: null });
        this.put(`r ${room}`, { store: "rooms", key: room, value: null });
      },
    };
  }

  /** Resolves when nothing is waiting to be written. */
  settled(): Promise<void> {
    return this.saved ? Promise.resolve() : new Promise((done) => this.idle.push(done));
  }

  protected put(name: string, write: Write) {
    this.waiting.delete(name); // so that the newest is written last
    this.waiting.set(name, write);
    if (!this.busy) void this.write();
  }

  /** Writes at once, without a pause. What arrives meanwhile goes together in the next write. */
  private async write() {
    this.busy = true;
    this.onChange();
    let pause = 0;
    while (this.waiting.size) {
      const batch = this.waiting;
      this.waiting = new Map();
      try {
        const db = await this.db;
        await new Promise<void>((done, fail) => {
          const change = db.transaction(stores, "readwrite");
          for (const { store, key, value } of batch.values()) {
            if (value === null) change.objectStore(store).delete(key);
            else change.objectStore(store).put(value);
          }
          change.oncomplete = () => done();
          change.onerror = change.onabort = () => fail(change.error);
        });
        this.problem = null;
        pause = 0;
      } catch (error) {
        // Nothing of the batch was written. Keep it, under anything newer, and try again.
        const newer = this.waiting;
        this.waiting = batch;
        for (const [name, write] of newer) {
          this.waiting.delete(name);
          this.waiting.set(name, write);
        }
        const full = (error as Error | null)?.name === "QuotaExceededError";
        if (full) await this.versions.clear().catch(() => {}); // they matter less than what's being written now
        this.problem = full ? "This browser has no space left for DevBox" : "This browser won't let DevBox save";
        this.onChange();
        pause = Math.min(10_000, pause ? pause * 2 : 500);
        await new Promise((done) => setTimeout(done, pause));
      }
    }
    this.busy = false;
    this.onChange();
    for (const done of this.idle.splice(0)) done();
  }
}

/** Keeps nothing, for a project that's only shown inside another page. */
export class Nowhere extends Keep {
  constructor() {
    super({ open: () => ({}) } as unknown as IDBFactory);
    this.versions.before = () => {};
  }
  protected override put() {}
}
