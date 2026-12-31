import { difference } from "../project/difference.ts";
import { freeName, wrongWith, type Content } from "../project/files.ts";
import { idOf, later, mostText, size, type Change, type Edit, type Id } from "./change.ts";
import { Text, type Patch } from "./text.ts";

export type File = {
  id: Id;
  /** Where people see it, or null if it's deleted. Two files can't be in one place, so this can differ from what was asked for. */
  path: string | null;
  asked: { path: string | null; by: Change };
  made: Change;
  text: Text;
  bytes: { data: Uint8Array; by: Change } | null;
};

/** A change to one stretch of a text, as an editor reports it: places in the text before any of them. */
export type Edits = { from: number; to: number; insert: string }[];

export type News =
  | { kind: "text"; file: File; patches: Patch[]; change: Change }
  | { kind: "files" | "title" | "people"; change: Change }
  | { kind: "ran"; change: Change & { t: "ran" } };

const fromBase64 = (data: string) => Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
function toBase64(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

/** A project that several people change at once. */
export class Room {
  /** The highest number we have from each site. */
  readonly have: Record<string, number> = {};
  /** The latest time of any change. */
  now = 0;
  title = "";
  private titled: Change | null = null;
  private all = new Map<Id, File>();
  private names = new Map<string, Change & { t: "who" }>();
  /** Files by the place where people see them. */
  files = new Map<string, File>();
  readonly site: string;

  /** Called for each change made here. */
  onChange: (change: Change) => void = () => {};
  /** Called for everyone's changes, after they count. */
  onNews: (news: News, mine: boolean) => void = () => {};

  constructor(site: string) {
    this.site = site;
  }

  /** The same project, to change on its own. */
  copy(site: string): Room {
    const twin = new Room(site);
    Object.assign(twin.have, this.have);
    twin.now = this.now;
    twin.title = this.title;
    twin.titled = this.titled;
    twin.names = new Map(this.names);
    for (const [id, file] of this.all) twin.all.set(id, { ...file, text: file.text.copy() });
    for (const [path, file] of this.files) twin.files.set(path, twin.all.get(file.id)!);
    return twin;
  }

  nameOf(site: string) {
    return this.names.get(site)?.name ?? "Someone";
  }
  get size() {
    return this.files.size;
  }
  file(id: Id) {
    return this.all.get(id);
  }
  content(file: File): Content {
    return file.bytes?.data ?? file.text.toString();
  }
  contents(): Map<string, Content> {
    return new Map([...this.files].map(([path, file]) => [path, this.content(file)]));
  }

  // Everyone's changes

  knows(change: Change) {
    return (this.have[change.site] ?? 0) >= change.count;
  }

  /** Whether everything that a change builds on is here. */
  ready(change: Change): boolean {
    if ((this.have[change.site] ?? 0) + 1 !== change.count) return false;
    if (!("on" in change)) return true;
    const file = this.all.get(change.on);
    if (!file) return false;
    if (change.t === "type") return !change.at || file.text.has(change.at);
    if (change.t === "cut") return change.cut.every((range) => file.text.hasAll(range));
    return true;
  }

  /** Takes in a change once. Changes from one site have to come in order. */
  apply(change: Change, mine = false) {
    if (this.knows(change)) return;
    if (!this.ready(change)) throw new Error(`Change ${idOf(change)} came too early`);
    this.have[change.site] = change.count + size(change) - 1;
    this.now = Math.max(this.now, change.time);
    const news = this.take(change);
    if (news) this.onNews(news, mine);
  }

  private take(change: Change): News | null {
    switch (change.t) {
      case "file": {
        const file: File = { id: idOf(change), path: null, asked: { path: change.path, by: change }, made: change, text: new Text(), bytes: null };
        this.all.set(file.id, file);
        this.arrange();
        return { kind: "files", change };
      }
      case "path": {
        const file = this.all.get(change.on)!;
        if (!later(change, file.asked.by)) return null;
        file.asked = { path: change.path, by: change };
        this.arrange();
        return { kind: "files", change };
      }
      case "type": {
        const file = this.all.get(change.on)!;
        return { kind: "text", file, patches: [file.text.type(change.site, change.count, change.at, change.side, change.text)], change };
      }
      case "cut": {
        const file = this.all.get(change.on)!;
        return { kind: "text", file, patches: file.text.cut(change.cut), change };
      }
      case "bytes": {
        const file = this.all.get(change.on)!;
        if (file.bytes && !later(change, file.bytes.by)) return null;
        file.bytes = { data: fromBase64(change.data), by: change };
        return { kind: "files", change };
      }
      case "title":
        if (this.titled && !later(change, this.titled)) return null;
        this.titled = change;
        this.title = change.title;
        return { kind: "title", change };
      case "who": {
        const known = this.names.get(change.site);
        if (!known || later(change, known)) this.names.set(change.site, change);
        return { kind: "people", change };
      }
      case "ran":
        return { kind: "ran", change };
    }
  }

  /** Gives every file a place. If two were given the same one, the older keeps it. */
  private arrange() {
    const places = new Map<string, File>();
    const files = [...this.all.values()].sort((a, b) => (later(a.made, b.made) ? 1 : -1));
    const taken = new Map<string, string>();
    for (const file of files) {
      let path = file.asked.path;
      if (path !== null && wrongWith(path, taken)) {
        path = freeName(path, (other) => taken.has(other));
        if (wrongWith(path, taken)) path = freeName(path.replaceAll("/", " "), (other) => wrongWith(other, taken) !== null);
      }
      file.path = path;
      if (path === null) continue;
      taken.set(path, "");
      places.set(path, file);
    }
    this.files = places;
  }

  // What happens here

  private make(edit: Edit): Change {
    const change = { ...edit, site: this.site, count: (this.have[this.site] ?? 0) + 1, time: this.now + 1 } as Change;
    this.apply(change, true);
    this.onChange(change);
    return change;
  }

  who(name: string) {
    this.make({ t: "who", name });
  }
  retitle(title: string) {
    if (title !== this.title) this.make({ t: "title", title });
  }
  ran(path: string, ok: boolean) {
    this.make({ t: "ran", path, ok });
  }

  add(path: string, content: Content): File {
    const file = this.all.get(idOf(this.make({ t: "file", path })))!;
    this.fill(file, content);
    return file;
  }

  /** Puts new content in a file, such as one that was uploaded again. */
  fill(file: File, content: Content) {
    if (typeof content !== "string") return void this.make({ t: "bytes", on: file.id, data: toBase64(content) });
    const text = content.replace(/\r\n?/g, "\n");
    // Only what differs, so that the rest stays whoever's it was, and cursors stay where they are.
    const edit = difference(file.text.toString(), text);
    if (edit) this.edit(file, [edit]);
  }

  move(file: File, path: string | null) {
    this.make({ t: "path", on: file.id, path });
  }

  /** Someone typed here. */
  edit(file: File, edits: Edits) {
    // From the end, so that the places before stay right.
    for (const { from, to, insert } of edits.toSorted((a, b) => b.from - a.from)) {
      if (to > from) {
        // A long cut can be made of many pieces.
        const ranges = file.text.ranges(from, to);
        for (let i = 0; i < ranges.length; i += 1000) this.make({ t: "cut", on: file.id, cut: ranges.slice(i, i + 1000) });
      }
      for (let i = 0; i < insert.length; ) {
        let end = Math.min(insert.length, i + mostText);
        // Never between the two halves of one character, such as an emoji.
        if (end < insert.length && /[\uD800-\uDBFF]/.test(insert[end - 1]!)) end--;
        this.make({ t: "type", on: file.id, ...file.text.spot(from + i), text: insert.slice(i, end) });
        i = end;
      }
    }
  }
}
