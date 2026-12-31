import { DatabaseSync } from "node:sqlite";
import type { Change } from "../room/change.ts";
import type { Report, Reported } from "../room/report.ts";

export type Row = { n: number; room: string; body: string };

/** Every change in every room, in the order the server saved them, and every shared copy. */
export class Store {
  private db: DatabaseSync;
  private sql;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    // While a new version of this server replaces the old one, both have this file open.
    // WAL and the timeout let them take turns.
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS changes (
        n INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, site TEXT NOT NULL, count INTEGER NOT NULL,
        body TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE (room, site, count)
      );
      CREATE INDEX IF NOT EXISTS changes_room ON changes (room, n);
      CREATE TABLE IF NOT EXISTS copies (name TEXT PRIMARY KEY, body BLOB NOT NULL, used INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS removed (name TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS replays (name TEXT PRIMARY KEY, room TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS reports (name TEXT NOT NULL, why TEXT NOT NULL, words TEXT NOT NULL, at INTEGER NOT NULL);
    `);
    this.sql = {
      add: this.db.prepare("INSERT INTO changes (room, site, count, body, at) VALUES (?, ?, ?, ?, ?)"),
      after: this.db.prepare("SELECT n, room, body FROM changes WHERE n > ? ORDER BY n"),
      room: this.db.prepare("SELECT n, room, body FROM changes WHERE room = ? AND n > ? ORDER BY n"),
      last: this.db.prepare("SELECT coalesce(max(n), 0) AS n FROM changes"),
      has: this.db.prepare("SELECT 1 FROM changes WHERE room = ? LIMIT 1"),
      rooms: this.db.prepare("SELECT count(DISTINCT room) AS n FROM changes"),
      quiet: this.db.prepare("SELECT room FROM changes GROUP BY room HAVING max(at) < ?"),
      drop: this.db.prepare("DELETE FROM changes WHERE room = ?"),
      keep: this.db.prepare("INSERT INTO copies (name, body, used) VALUES (?, ?, ?)"),
      copy: this.db.prepare("SELECT body FROM copies WHERE name = ?"),
      use: this.db.prepare("UPDATE copies SET used = ? WHERE name = ?"),
      dropCopy: this.db.prepare("DELETE FROM copies WHERE name = ?"),
      dropCopies: this.db.prepare("DELETE FROM copies WHERE used < ? AND name NOT IN (SELECT name FROM reports)"),
      remove: this.db.prepare("INSERT OR IGNORE INTO removed (name, at) VALUES (?, ?)"),
      removed: this.db.prepare("SELECT 1 FROM removed WHERE name = ?"),
      addReplay: this.db.prepare("INSERT OR IGNORE INTO replays (name, room) VALUES (?, ?)"),
      replayOf: this.db.prepare("SELECT name FROM replays WHERE room = ?"),
      replay: this.db.prepare("SELECT room FROM replays WHERE name = ?"),
      dropReplay: this.db.prepare("DELETE FROM replays WHERE room = ?"),
      history: this.db.prepare("SELECT body, at FROM changes WHERE room = ? ORDER BY n"),
      report: this.db.prepare("INSERT INTO reports (name, why, words, at) VALUES (?, ?, ?, ?)"),
      reports: this.db.prepare("SELECT name, why, words, at FROM reports ORDER BY at"),
      dropReports: this.db.prepare("DELETE FROM reports WHERE name = ?"),
      dropOldReports: this.db.prepare("DELETE FROM reports WHERE at < ?"),
      bytes: this.db.prepare("SELECT (page_count - freelist_count) * page_size AS n FROM pragma_page_count, pragma_freelist_count, pragma_page_size"),
      version: this.db.prepare("PRAGMA data_version"),
    };
  }

  /** Does everything in `work`, or nothing if it throws. */
  together(work: () => void) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      work();
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  add(room: string, change: Change, body: string) {
    this.sql.add.run(room, change.site, change.count, body, Date.now());
  }
  after(n: number) {
    return this.sql.after.all(n) as Row[];
  }
  room(room: string, after = 0) {
    return this.sql.room.iterate(room, after) as Iterable<Row>;
  }
  last() {
    return (this.sql.last.get() as { n: number }).n;
  }
  has(room: string) {
    return this.sql.has.get(room) !== undefined;
  }
  countRooms() {
    return (this.sql.rooms.get() as { n: number }).n;
  }
  /** The size of everything saved. Space left by deleted rooms doesn't count. */
  bytes() {
    return (this.sql.bytes.get() as { n: number }).n;
  }
  /** This number changes when another process has written to the file. */
  version() {
    return (this.sql.version.get() as { data_version: number }).data_version;
  }

  /** Deletes rooms that nobody has changed since `before`, except these. */
  dropQuiet(before: number, except: Set<string>) {
    const quiet = (this.sql.quiet.all(before) as { room: string }[]).filter(({ room }) => !except.has(room));
    for (const { room } of quiet) {
      this.sql.drop.run(room);
      this.sql.dropReplay.run(room);
    }
    return quiet.length;
  }

  /** The name under which people can watch a room, and not change it. It says nothing about the room's own name. */
  replayOf(room: string, fresh: string): string {
    this.sql.addReplay.run(fresh, room);
    return (this.sql.replayOf.get(room) as { name: string }).name;
  }
  replay(name: string): string | null {
    return (this.sql.replay.get(name) as { room: string } | undefined)?.room ?? null;
  }
  /** Every change with the moment it was saved, as one JSON list. */
  history(room: string): string {
    const parts: string[] = [];
    for (const { body, at } of this.sql.history.iterate(room) as Iterable<{ body: string; at: number }>) parts.push(`[${at},${body}]`);
    return `[${parts.join()}]`;
  }

  keepCopy(name: string, body: Uint8Array) {
    this.sql.keep.run(name, body, Date.now());
  }
  copy(name: string): Uint8Array | null {
    const found = this.sql.copy.get(name) as { body: Uint8Array } | undefined;
    if (found) this.sql.use.run(Date.now(), name);
    return found?.body ?? null;
  }
  dropCopies(before: number) {
    this.sql.dropCopies.run(before);
  }

  report({ name, why, words }: Report) {
    this.sql.report.run(name, why, words, Date.now());
  }
  /** Oldest first, together for each shared project. */
  reports(): Reported[] {
    const found = new Map<string, Reported>();
    for (const { name, ...report } of this.sql.reports.all() as (Reported["reports"][number] & { name: string })[]) {
      if (!found.has(name)) found.set(name, { name, reports: [] });
      found.get(name)!.reports.push(report);
    }
    return [...found.values()];
  }
  dropReports(name: string) {
    this.sql.dropReports.run(name);
  }
  dropOldReports(before: number) {
    this.sql.dropOldReports.run(before);
  }

  /** Deletes a room or copy, and remembers its name so that nobody's browser brings it back. */
  remove(name: string) {
    this.together(() => {
      this.sql.remove.run(name, Date.now());
      this.sql.drop.run(name);
      this.sql.dropCopy.run(name);
      this.sql.dropReplay.run(name);
      this.sql.dropReports.run(name);
    });
  }
  removed(name: string) {
    return this.sql.removed.get(name) !== undefined;
  }

  close() {
    this.db.close();
  }
}
