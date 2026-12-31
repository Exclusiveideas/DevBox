import type { Content, Files } from "../../project/files.ts";

// Earlier versions of each project, so that nobody has to save one. They have a database
// of their own: if it's full or broken, saving the project itself carries on.

/** A version names what was in each file. Files that didn't change are kept once. */
export type Version = { project: string; time: number; files: { path: string; piece: string; size: number }[] };
type Piece = { project: string; piece: string; content: Content };

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
/** After a pause this long, what's there is worth keeping before it changes. */
const pause = 2 * minute;
/** And while someone goes on writing, once in this long. */
const often = 5 * minute;
const most = { versions: 100, size: 40_000_000 };

const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((done, fail) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });
const all = (project: string) => IDBKeyRange.bound([project], [project, []]);

/** Which versions to keep: the newest 20, then one an hour for two days, then one a day. */
export function worthKeeping(newestFirst: Version[], now: number): Version[] {
  const slots = new Set<string>();
  const sizes = new Map<string, number>();
  let size = 0;
  const kept: Version[] = [];
  for (const version of newestFirst) {
    const { time } = version;
    const slot = now - time < 2 * day ? `h${Math.floor(time / hour)}` : `d${Math.floor(time / day)}`;
    if (kept.length >= 20 && slots.has(slot)) continue;
    slots.add(slot);
    for (const { piece, size: more } of version.files) {
      if (sizes.has(piece)) continue;
      sizes.set(piece, more);
      size += more;
    }
    if (kept.length && (kept.length >= most.versions || size > most.size)) break;
    kept.push(version);
  }
  return kept;
}

const alike = (a: Version["files"], b: Version["files"]) => {
  const pieces = new Map(a.map(({ path, piece }) => [path, piece]));
  return a.length === b.length && b.every(({ path, piece }) => pieces.get(path) === piece);
};

async function nameFor(content: Content) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return (typeof content === "string" ? "t" : "b") + [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class Versions {
  private db: Promise<IDBDatabase> | null = null;
  private readonly open: () => IDBOpenDBRequest;
  /** One thing at a time, in the order it was asked for. */
  private line: Promise<unknown> = Promise.resolve();
  private project = "";
  private touched = 0;
  private taken = 0;

  constructor(factory: IDBFactory, name: string) {
    this.open = () => factory.open(name, 1);
  }

  private get store() {
    this.db ??= new Promise((done, fail) => {
      const request = this.open();
      request.onupgradeneeded = () => {
        request.result.createObjectStore("versions", { keyPath: ["project", "time"] });
        request.result.createObjectStore("pieces", { keyPath: ["project", "piece"] });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        done(request.result);
      };
      request.onerror = () => fail(request.error);
    });
    return this.db;
  }

  private next<T>(what: () => Promise<T>): Promise<T> {
    const result = this.line.then(what);
    this.line = result.catch(() => {});
    return result;
  }

  /** The project is about to change. If it's been a while, or this change is a large one, keeps it as it is now. */
  before(project: string, files: Files, large = false) {
    const now = Date.now();
    if (project !== this.project) this.touched = this.taken = 0;
    this.project = project;
    const rested = now - this.touched > pause;
    this.touched = now;
    if (!files.size || (!large && !rested && now - this.taken < often)) return;
    this.taken = now;
    const copy = new Map(files);
    this.next(() => this.put(project, now, copy)).catch(() => {}); // the project itself is safe either way
  }

  private async put(project: string, time: number, files: Files) {
    const pieces = new Map<string, Piece>();
    const list: Version["files"] = [];
    for (const [path, content] of files) {
      const piece = await nameFor(content);
      pieces.set(piece, { project, piece, content });
      list.push({ path, piece, size: content.length });
    }
    const change = (await this.store).transaction(["versions", "pieces"], "readwrite");
    const done = new Promise<void>((good, bad) => {
      change.oncomplete = () => good();
      change.onabort = change.onerror = () => bad(change.error);
    });
    done.catch(() => {});
    const versions = change.objectStore("versions");
    const shelf = change.objectStore("pieces");
    const [before, known] = await Promise.all([wait<Version[]>(versions.getAll(all(project))), wait(shelf.getAllKeys(all(project)))]);
    const last = before.at(-1);
    if (last && alike(last.files, list)) return done;
    while (before.some((version) => version.time === time)) time++;
    const fresh: Version = { project, time, files: list };
    const kept = worthKeeping([fresh, ...before.reverse()], time);
    const needed = new Set(kept.flatMap((version) => version.files.map(({ piece }) => piece)));
    const there = new Set(known.map((key) => (key as [string, string])[1]));
    for (const [name, piece] of pieces) if (!there.has(name)) shelf.put(piece);
    for (const name of there) if (!needed.has(name)) shelf.delete([project, name]);
    for (const version of before) if (!kept.includes(version)) versions.delete([project, version.time]);
    versions.put(fresh);
    return done;
  }

  /** The newest comes first. */
  list(project: string): Promise<Version[]> {
    return this.next(async () => (await wait<Version[]>((await this.store).transaction("versions").objectStore("versions").getAll(all(project)))).reverse());
  }

  files({ project, files }: Version): Promise<Map<string, Content>> {
    return this.next(async () => {
      const shelf = (await this.store).transaction("pieces").objectStore("pieces");
      const found = await Promise.all(files.map(({ piece }) => wait<Piece | undefined>(shelf.get([project, piece]))));
      return new Map(files.flatMap(({ path }, n) => (found[n] ? [[path, found[n].content] as const] : [])));
    });
  }

  forget(project: string) {
    return this.clear(all(project));
  }

  /** Lets go of every version, as when the browser needs the space for the projects. */
  clear(which?: IDBKeyRange): Promise<void> {
    return this.next(async () => {
      const change = (await this.store).transaction(["versions", "pieces"], "readwrite");
      for (const name of ["versions", "pieces"]) change.objectStore(name).delete(which ?? IDBKeyRange.lowerBound([]));
      await new Promise<void>((done, fail) => {
        change.oncomplete = () => done();
        change.onabort = change.onerror = () => fail(change.error);
      });
    });
  }
}
