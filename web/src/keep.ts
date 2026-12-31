import type { Content } from "../../project/files.ts";

// Everything is kept in this browser, in IndexedDB: one record for each project,
// and one for each file, so typing in one file never rewrites another.

export type About = { id: string; name: string; made: number; opened: number; tabs: string[]; active: string | null };
type Kept = { project: string; path: string; content: Content };
type Write = { store: "projects"; key: string; value: About | null } | { store: "files"; key: [string, string]; value: Kept | null };

const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((done, fail) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });

export class Keep {
  private db: Promise<IDBDatabase>;
  private waiting = new Map<string, Write>();
  private busy = false;
  private idle: (() => void)[] = [];
  /** Null while all is well, or the reason why the browser can't save. */
  problem: string | null = null;
  onChange = () => {};

  constructor(factory: IDBFactory = indexedDB, name = "devbox") {
    this.db = new Promise((done, fail) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("projects", { keyPath: "id" });
        request.result.createObjectStore("files", { keyPath: ["project", "path"] });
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
  }

  /** Resolves when nothing is waiting to be written. */
  settled(): Promise<void> {
    return this.saved ? Promise.resolve() : new Promise((done) => this.idle.push(done));
  }

  private put(name: string, write: Write) {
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
          const change = db.transaction(["projects", "files"], "readwrite");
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
        this.waiting = new Map([...batch, ...this.waiting]);
        this.problem = (error as Error | null)?.name === "QuotaExceededError" ? "This browser has no space left for DevBox" : "This browser won't let DevBox save";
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
