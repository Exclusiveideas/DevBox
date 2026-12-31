import { freeName, inside, limits, moves, same, sizeOf, type Content, type Files } from "../../project/files.ts";
import { examples } from "../../project/examples.ts";
import { templates } from "../../project/templates.ts";
import { limits as roomLimits } from "../../room/change.ts";
import type { File, News } from "../../room/room.ts";
import type { Patch } from "../../room/text.ts";
import type { About, Keep } from "./keep.ts";
import { LiveRoom } from "./live.ts";
import { Colours, myName } from "./who.ts";

type Heard = { project: string; path: string; content: Content | null } | { project: string; about: About | null };

/** The text of a file changed. `key` names the file even after it moves. */
export type TextNews = { path: string | null; key: string; elsewhere: boolean; patches: Patch[] | null };
export type Told = { text: string; act?: () => void; button?: string };

const newId = (length = 10) => {
  let id = "";
  // 252 is the most that 36 goes into evenly, so every letter is as likely as the others.
  while (id.length < length) for (const n of crypto.getRandomValues(new Uint8Array(length))) if (n < 252 && id.length < length) id += (n % 36).toString(36);
  return id;
};
const firstOf = (files: Files) => ["index.html", "README.md", "main.py", "main.js"].find((path) => files.has(path)) ?? [...files.keys()][0] ?? null;

/** The open project, the list of all projects, and every way to change them. */
export class Workspace {
  projects: About[] = [];
  about: About | null = null;
  files: Files = new Map();
  /** Goes up whenever something other than the text of a file changes. */
  version = 0;
  private seen = new Set<() => void>();
  private texts = new Set<(news: TextNews) => void>();
  private others: BroadcastChannel | null = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("devbox");
  readonly keep: Keep;

  /** The room that the open project is in, if people share it. */
  live: LiveRoom | null = null;
  /** A room we're on the way into. There's no project until it has arrived. */
  joining: LiveRoom | null = null;
  /** Goes up when all the text was replaced, so that the editor starts afresh. */
  era = 0;
  readonly colours = new Colours();
  /** Someone's cursor moved. */
  onHere: () => void = () => {};
  private told: Told[] = [];
  private listener: ((told: Told) => void) | null = null;
  /** The path that each file had when we last looked. */
  private places = new Map<string, string>();
  private known = new WeakMap<File, Content>();
  /** The change is on its way from the editor, which has it already. */
  private typing = false;
  private turn = 0;

  constructor(keep: Keep) {
    this.keep = keep;
    keep.onChange = () => this.changed();
    if (this.others) this.others.onmessage = ({ data }: MessageEvent<Heard>) => this.hear(data);
  }

  subscribe = (listener: () => void) => {
    this.seen.add(listener);
    return () => void this.seen.delete(listener);
  };
  onText(listener: (news: TextNews) => void) {
    this.texts.add(listener);
    return () => void this.texts.delete(listener);
  }
  private tellText(news: TextNews) {
    for (const listener of this.texts) listener(news);
  }
  changed() {
    this.version++;
    for (const listener of this.seen) listener();
  }

  /** Something the person should know, in words. */
  onTold(listener: (told: Told) => void) {
    this.listener = listener;
    for (const one of this.told.splice(0)) listener(one);
  }
  private say(told: Told) {
    if (this.listener) this.listener(told);
    else this.told.push(told);
  }

  // Projects

  async start(wanted: string | null) {
    this.projects = await this.keep.projects();
    const project = this.projects.find(({ id }) => id === wanted) ?? this.projects[0];
    if (project) await this.open(project.id);
    else this.create("Boxes", "page");
  }

  async open(id: string) {
    const found = this.projects.find((project) => project.id === id);
    if (!found) return;
    const turn = ++this.turn;
    // What was typed last may still be on its way to the disk.
    if (!this.keep.problem) await this.keep.settled();
    if (found.room) {
      const live = this.enter(found.room, false);
      await live.opened;
      if (turn !== this.turn) return live.close();
      this.leave();
      this.live = live;
      this.about = { ...found, opened: Date.now() };
      this.listen(live);
      this.refill();
      live.onRestart = () => this.refill();
      return this.setAbout(this.about);
    }
    const files = await this.keep.files(id);
    if (turn !== this.turn) return;
    this.leave();
    const about = { ...found, opened: Date.now(), tabs: found.tabs.filter((path) => files.has(path)) };
    if (!about.active || !files.has(about.active)) about.active = about.tabs[0] ?? null;
    this.files = files;
    this.setAbout(about);
  }

  /** Starts a project from a template, or from files that came from somewhere else. */
  create(name: string, from: string | Files, more: Partial<About> = {}) {
    this.turn++;
    this.leave();
    const template = typeof from === "string" ? [...examples, ...templates].find(({ id }) => id === from)! : null;
    const files = new Map(template ? Object.entries(template.files) : (from as Files));
    const first = template?.open ?? firstOf(files);
    const now = Date.now();
    const taken = new Set(this.projects.map((project) => project.name));
    const about: About = {
      id: newId(), name: freeName(name, (other) => taken.has(other)), made: now, opened: now, tabs: first ? [first] : [], active: first, ...more,
    };
    this.files = files;
    for (const [path, content] of files) this.keep.file(about.id, path, content);
    this.setAbout(about);
  }

  rename(name: string) {
    const to = name.trim().slice(0, 80);
    if (!this.about || !to) return;
    if (this.live) this.live.room.retitle(to);
    else this.setAbout({ ...this.about, name: to });
  }

  duplicate() {
    if (this.about) this.create(this.about.name, this.files);
  }

  async remove(id: string) {
    const room = this.projects.find((project) => project.id === id)?.room;
    if (this.about?.id === id) this.leave();
    this.projects = this.projects.filter((project) => project.id !== id);
    this.tell({ project: id, about: null });
    if (this.about?.id === id) await this.openAnother();
    this.changed();
    if (room) this.keep.log(room).clear();
    await this.keep.forget(id);
  }

  private async openAnother() {
    this.about = null;
    this.files = new Map();
    if (this.projects[0]) await this.open(this.projects[0].id);
    else this.create("Boxes", "page");
  }

  private setAbout(about: About) {
    this.about = about;
    this.projects = [about, ...this.projects.filter(({ id }) => id !== about.id)].sort((a, b) => b.opened - a.opened);
    this.keep.about(about);
    this.tell({ project: about.id, about });
    this.changed();
  }

  /** The person ran it, so from now on it may start by itself. */
  trust() {
    if (this.about?.strange) this.setAbout({ ...this.about, strange: undefined });
  }

  // Rooms

  private enter(room: string, fresh: boolean) {
    const live = new LiveRoom(`${location.origin.replace(/^http/, "ws")}/live/${room}`, myName() || "Someone", this.keep.log(room), fresh);
    addEventListener("online", live.hurry);
    addEventListener("offline", live.drop);
    return live;
  }

  private leave() {
    for (const live of [this.live, this.joining]) {
      if (!live) continue;
      removeEventListener("online", live.hurry);
      removeEventListener("offline", live.drop);
      live.onChange = live.onRestart = live.onHere = () => {};
      live.close();
    }
    this.live = this.joining = null;
    this.places.clear();
  }

  private listen(live: LiveRoom) {
    let where = "";
    live.onChange = () => {
      if (live.status === "gone") return this.apart(`This project isn't shared any more, so what you change stays with you. A shared project ends when nobody has changed it for a month.`);
      this.onHere();
      this.changed();
    };
    live.onHere = () => {
      this.onHere();
      const next = [...live.doing].map(([site, here]) => `${site} ${here.file}`).join();
      if (next === where) return;
      where = next;
      this.changed();
    };
    live.onRefused = (why) => {
      const { name } = this.about!;
      const files = new Map(this.files);
      this.projects = [this.aside(`${name}, my version`, files), ...this.projects];
      this.say({ text: `Your last changes couldn't go into the shared project. ${why} They're safe in “${name}, my version”, under Projects.` });
    };
  }

  /** Keeps files as another project, without opening it. */
  private aside(name: string, files: Files): About {
    const first = firstOf(files);
    const now = Date.now();
    const about: About = { id: newId(), name: name.slice(0, 80), made: now, opened: now - 1, tabs: first ? [first] : [], active: first };
    for (const [path, content] of files) this.keep.file(about.id, path, content);
    this.keep.about(about);
    this.tell({ project: about.id, about });
    return about;
  }

  /** Why this project can't be shared for writing together, or null if it can. */
  unfit(): string | null {
    const large = [...this.files].filter(([, content]) => sizeOf(content) > (typeof content === "string" ? roomLimits.text : roomLimits.bytes)).map(([path]) => path);
    if (large.length) return `${large[0]} is too large to write in together. A picture can be up to 400 KB, and a text up to 300,000 letters.`;
    if (this.files.size > roomLimits.files) return `A project can have up to ${roomLimits.files} files when you write together. This one has ${this.files.size}.`;
    if ([...this.files.values()].reduce((sum, content) => sum + sizeOf(content) * (typeof content === "string" ? 1.1 : 1.4), 0) > roomLimits.room * 0.8) return "This project is too large to write in together.";
    return null;
  }

  /** Puts the open project in a new room. */
  share() {
    if (this.live || this.unfit()) return;
    const about = this.about!;
    const room = newId(16);
    const live = this.enter(room, true);
    live.room.retitle(about.name);
    // The browser swaps the files for the room's changes in one go, or not at all.
    for (const [path, content] of this.files) {
      live.room.add(path, content);
      this.keep.file(about.id, path, null);
    }
    this.live = live;
    this.listen(live);
    this.about = { ...about, room };
    this.refill();
    live.onRestart = () => this.refill();
    this.setAbout(this.about);
  }

  /** Follows a link to a room. */
  async join(room: string) {
    this.projects = await this.keep.projects();
    const known = this.projects.find((project) => project.room === room);
    if (known) return this.open(known.id);
    const turn = ++this.turn;
    this.leave();
    const live = this.enter(room, false);
    this.joining = live;
    live.onChange = () => this.changed();
    live.onRestart = () => {
      if (turn !== this.turn) return;
      this.joining = null;
      this.live = live;
      this.listen(live);
      const now = Date.now();
      this.about = { id: newId(), name: "Shared project", made: now, opened: now, tabs: [], active: null, room, strange: true };
      this.refill();
      live.onRestart = () => this.refill();
      const first = firstOf(this.files);
      this.setAbout({ ...this.about, active: first, tabs: first ? [first] : [] });
    };
    this.changed();
  }

  /** Leaves the room, and keeps the project as it is now. */
  apart(why?: string) {
    const { live } = this;
    const about = this.about!;
    if (!live) return;
    this.leave();
    if (!live.loaded) {
      this.say({ text: "This shared project isn't there any more." });
      return void this.remove(about.id);
    }
    for (const [path, content] of this.files) this.keep.file(about.id, path, content);
    this.keep.log(about.room!).clear();
    this.era++;
    this.setAbout({ ...about, room: undefined });
    if (why) this.say({ text: why });
  }

  /** Takes everything from the room again. */
  private refill() {
    const { live } = this;
    if (!live) return;
    live.room.onNews = (news, mine) => this.news(news, mine);
    this.era++;
    this.places = new Map();
    this.arrange();
    const { tabs, active } = this.about!;
    this.about = { ...this.about!, name: live.room.title || this.about!.name, tabs: tabs.filter((path) => this.files.has(path)), active: active && this.files.has(active) ? active : null };
    this.changed();
  }

  private contentOf(file: File): Content {
    const known = this.known.get(file);
    if (known !== undefined) return known;
    const content = this.live!.room.content(file);
    this.known.set(file, content);
    return content;
  }

  /** Files came, went or moved. Whoever has one open keeps it open. */
  private arrange() {
    const before = this.places;
    this.files = new Map([...this.live!.room.files].map(([path, file]) => [path, this.contentOf(file)]));
    this.places = new Map([...this.live!.room.files].map(([path, file]) => [file.id, path]));
    if (!before.size) return;
    const keys = new Map([...before].map(([key, path]) => [path, key]));
    const about = this.about!;
    const now = (path: string) => this.places.get(keys.get(path) ?? "") ?? null;
    const tabs = about.tabs.map(now).filter((path) => path !== null);
    const next = { ...about, tabs, active: about.active && (now(about.active) ?? tabs[0] ?? null) };
    if (next.active !== about.active || tabs.join("\n") !== about.tabs.join("\n")) this.setAbout(next);
  }

  private news(news: News, mine: boolean) {
    const { room } = this.live!;
    // The files are still as they were a moment ago.
    if ((news.kind === "text" && !this.typing) || news.kind === "files") this.before();
    if (news.kind === "text") {
      const { file } = news;
      if (this.typing) return;
      this.known.delete(file);
      if (file.path !== null) (this.files as Map<string, Content>).set(file.path, this.contentOf(file));
      this.tellText({ path: file.path, key: file.id, elsewhere: true, patches: news.patches });
    } else if (news.kind === "files") {
      const { change } = news;
      const file = "on" in change ? room.file(change.on) : undefined;
      if (file && change.t === "bytes") this.known.delete(file);
      const was = file && this.places.get(file.id);
      this.arrange();
      if (file && was && file.path === null && !mine)
        this.say({
          text: `${room.nameOf(change.site)} deleted ${was}.`, button: "Put it back",
          act: () => this.live?.room === room && file.path === null && room.move(file, was),
        });
      this.changed();
    } else if (news.kind === "title") this.setAbout({ ...this.about!, name: room.title || "Shared project" });
  }

  /** A name for a file that stays the same when others move it. */
  keyOf(path: string) {
    return this.live?.room.files.get(path)?.id ?? path;
  }
  pathOf(key: string) {
    return this.live ? (this.places.get(key) ?? null) : this.files.has(key) ? key : null;
  }

  /** Whether an editor may grow this file. In a room there's a limit, and going past it would lose work. */
  fits(length: number) {
    if (!this.live || (length <= roomLimits.text && !this.live.full)) return true;
    this.say({ text: length > roomLimits.text ? "A file can have up to 300,000 letters when you write together." : "This shared project is full. Leave it to keep a copy of your own, which can grow." });
    return false;
  }

  // Tabs

  show(path: string | null) {
    const about = this.about;
    if (!about || (path && !this.files.has(path))) return;
    this.setAbout({ ...about, active: path, tabs: path && !about.tabs.includes(path) ? [...about.tabs, path] : about.tabs });
  }

  close(path: string) {
    const about = this.about!;
    const at = about.tabs.indexOf(path);
    const tabs = about.tabs.filter((tab) => tab !== path);
    this.setAbout({ ...about, tabs, active: about.active === path ? (tabs[Math.min(at, tabs.length - 1)] ?? null) : about.active });
  }

  // Files

  /** Everything that changes the files says so first, so that there's an earlier version to go back to. */
  private before(large = false) {
    if (this.about) this.keep.versions.before(this.about.id, this.files, large);
  }

  /** Makes the project what it was, and returns a way back. Whatever doesn't fit in a shared project is left out. */
  restore(files: Files): { left: string[]; undo: () => void } {
    const { id } = this.about!;
    const was = new Map(this.files);
    this.before(true);
    const undo = () => void (this.about?.id === id && this.restore(was));
    if (this.live) {
      const { room } = this.live;
      for (const [path, file] of room.files) if (!files.has(path)) room.move(file, null);
      return { left: this.addTogether(new Map([...files].filter(([path, content]) => !same(this.files.get(path), content)))), undo };
    }
    const changed = [...new Set([...was.keys(), ...files.keys()])].filter((path) => !same(was.get(path), files.get(path)));
    this.files = new Map(files);
    for (const path of changed) this.store(path, files.get(path) ?? null);
    const about = this.about!;
    const tabs = about.tabs.filter((path) => files.has(path));
    const active = about.active && files.has(about.active) ? about.active : (tabs[0] ?? firstOf(files));
    this.setAbout({ ...about, active, tabs: active && !tabs.includes(active) ? [...tabs, active] : tabs });
    for (const path of changed) this.tellText({ path, key: path, elsewhere: true, patches: null });
    return { left: [], undo };
  }

  /** Someone typed in a file. The path comes from the editor's own text, never from what's on screen. */
  type(project: string, key: string, content: string, edits?: { from: number; to: number; insert: string }[]) {
    if (this.about?.id !== project) return;
    if (this.live) {
      const { room } = this.live;
      const file = room.file(key);
      if (!file) return;
      this.before();
      this.typing = true;
      if (edits) room.edit(file, edits);
      if (!edits || file.text.length !== content.length) room.fill(file, content);
      this.typing = false;
      this.known.set(file, content);
      if (file.path !== null) (this.files as Map<string, Content>).set(file.path, content);
      return this.tellText({ path: file.path, key, elsewhere: false, patches: null });
    }
    const path = key;
    if (!this.files.has(path)) return;
    this.before();
    (this.files as Map<string, Content>).set(path, content);
    this.store(path, content);
    this.tellText({ path, key, elsewhere: false, patches: null });
  }

  /** Adds or replaces files. Returns the ones that don't fit. */
  add(added: Files): string[] {
    this.before([...added.keys()].some((path) => this.files.has(path)));
    if (this.live) return this.addTogether(added);
    const files = new Map(this.files);
    let total = [...files.values()].reduce((sum, content) => sum + sizeOf(content), 0);
    const left: string[] = [];
    for (const [path, content] of added) {
      total += sizeOf(content) - sizeOf(files.get(path) ?? "");
      if (sizeOf(content) > limits.file || total > limits.project || (files.size >= limits.files && !files.has(path))) {
        total -= sizeOf(content) - sizeOf(files.get(path) ?? "");
        left.push(path);
        continue;
      }
      files.set(path, content);
      this.store(path, content);
    }
    this.files = files;
    this.changed();
    for (const path of added.keys()) this.tellText({ path, key: path, elsewhere: true, patches: null });
    return left;
  }

  private addTogether(added: Files): string[] {
    const { room } = this.live!;
    const left: string[] = [];
    for (const [path, content] of added) {
      const text = typeof content === "string";
      let file = room.files.get(path);
      if (sizeOf(content) > (text ? roomLimits.text : roomLimits.bytes) || this.live!.full || (!file && room.size >= roomLimits.files)) {
        left.push(path);
        continue;
      }
      // Text and pictures are kept in different ways, so one can't turn into the other.
      if (file && text !== (file.bytes === null)) {
        room.move(file, null);
        file = undefined;
      }
      if (file) room.fill(file, content);
      else room.add(path, content);
    }
    return left;
  }

  move(from: string, to: string) {
    const changes = moves(this.files, from, to);
    this.before();
    if (this.live) {
      const { room } = this.live;
      const files = [...changes].map(([path, next]) => [room.files.get(path)!, next] as const);
      for (const [file, next] of files) room.move(file, next);
      return changes;
    }
    const files = new Map(this.files);
    for (const path of changes.keys()) {
      files.delete(path);
      this.store(path, null);
    }
    for (const [path, next] of changes) {
      files.set(next, this.files.get(path)!);
      this.store(next, this.files.get(path)!);
    }
    this.files = files;
    const about = this.about!;
    this.setAbout({
      ...about,
      tabs: about.tabs.map((path) => changes.get(path) ?? path),
      active: about.active && (changes.get(about.active) ?? about.active),
    });
    return changes;
  }

  /** Deletes a file or a folder, and returns a way to bring it back. */
  delete(place: string): () => void {
    this.before(true);
    if (this.live) {
      const { room } = this.live;
      const gone = inside(this.files, place).map((path) => [path, room.files.get(path)!] as const);
      const { active } = this.about!;
      for (const [, file] of gone) room.move(file, null);
      return () => {
        if (this.live?.room !== room) return;
        for (const [path, file] of gone) if (file.path === null) room.move(file, path);
        if (active && this.files.has(active)) this.show(active);
      };
    }
    const before = this.about!;
    const gone = new Map(inside(this.files, place).map((path) => [path, this.files.get(path)!]));
    const files = new Map(this.files);
    for (const path of gone.keys()) {
      files.delete(path);
      this.store(path, null);
    }
    this.files = files;
    const tabs = before.tabs.filter((path) => !gone.has(path));
    this.setAbout({ ...before, tabs, active: before.active && gone.has(before.active) ? (tabs[0] ?? null) : before.active });
    return () => {
      if (this.about?.id !== before.id) return;
      const back = new Map([...gone].map(([path, content]) => [freeName(path, (other) => this.files.has(other)), content]));
      this.add(back);
      this.show([...back.keys()].find((path) => path === before.active) ?? this.about.active);
    };
  }

  private store(path: string, content: Content | null) {
    this.keep.file(this.about!.id, path, content);
    this.tell({ project: this.about!.id, path, content });
  }

  // The same project open in two tabs of this browser

  private tell(news: Heard) {
    // The other tab may read the project again, so it has to be on disk first.
    if ("about" in news) void this.keep.settled().then(() => this.others?.postMessage(news));
    else this.others?.postMessage(news);
  }

  private hear(news: Heard) {
    if ("about" in news) {
      const { about } = news;
      const mine = this.projects.find(({ id }) => id === news.project);
      this.projects = this.projects.filter(({ id }) => id !== news.project);
      // Each tab keeps its own open files. The name is shared.
      if (about) this.projects.push(mine ? { ...mine, name: about.name, room: about.room } : about);
      this.projects.sort((a, b) => b.opened - a.opened);
      if (this.about?.id === news.project) {
        if (about && about.room !== this.about.room) return void this.open(news.project);
        if (about) this.about = { ...this.about, name: about.name };
        else void this.openAnother();
      }
    } else if (this.about?.id === news.project && !this.live) {
      const files = new Map(this.files);
      if (news.content === null) {
        files.delete(news.path);
        const tabs = this.about.tabs.filter((path) => path !== news.path);
        this.about = { ...this.about, tabs, active: this.about.active === news.path ? (tabs[0] ?? null) : this.about.active };
      } else files.set(news.path, news.content);
      this.files = files;
      this.tellText({ path: news.path, key: news.path, elsewhere: true, patches: null });
    } else return;
    this.changed();
  }
}
