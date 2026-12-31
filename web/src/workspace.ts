import { freeName, inside, limits, moves, sizeOf, type Content, type Files } from "../../project/files.ts";
import { templates } from "../../project/templates.ts";
import type { About, Keep } from "./keep.ts";

type Heard = { project: string; path: string; content: Content | null } | { project: string; about: About | null };

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => (n % 36).toString(36)).join("");

/** The open project, the list of all projects, and every way to change them. */
export class Workspace {
  projects: About[] = [];
  about: About | null = null;
  files: Files = new Map();
  /** Goes up whenever something other than the text of a file changes. */
  version = 0;
  private seen = new Set<() => void>();
  private texts = new Set<(path: string, elsewhere: boolean) => void>();
  private others: BroadcastChannel | null = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("devbox");
  readonly keep: Keep;

  constructor(keep: Keep) {
    this.keep = keep;
    keep.onChange = () => this.changed();
    if (this.others) this.others.onmessage = ({ data }: MessageEvent<Heard>) => this.hear(data);
  }

  subscribe = (listener: () => void) => {
    this.seen.add(listener);
    return () => void this.seen.delete(listener);
  };
  onText(listener: (path: string, elsewhere: boolean) => void) {
    this.texts.add(listener);
    return () => void this.texts.delete(listener);
  }
  changed() {
    this.version++;
    for (const listener of this.seen) listener();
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
    // What was typed last may still be on its way to the disk.
    if (!this.keep.problem) await this.keep.settled();
    const files = await this.keep.files(id);
    const about = { ...found, opened: Date.now(), tabs: found.tabs.filter((path) => files.has(path)) };
    if (!about.active || !files.has(about.active)) about.active = about.tabs[0] ?? null;
    this.files = files;
    this.setAbout(about);
  }

  /** Starts a project from a template, or from files that came from somewhere else. */
  create(name: string, from: string | Files) {
    const template = typeof from === "string" ? templates.find(({ id }) => id === from)! : null;
    const files = new Map(template ? Object.entries(template.files) : (from as Files));
    const first = template?.open ?? ["index.html", "README.md", "main.py", "main.js"].find((path) => files.has(path)) ?? [...files.keys()][0] ?? null;
    const now = Date.now();
    const taken = new Set(this.projects.map((project) => project.name));
    const about: About = {
      id: newId(), name: freeName(name, (other) => taken.has(other)), made: now, opened: now, tabs: first ? [first] : [], active: first,
    };
    this.files = files;
    for (const [path, content] of files) this.keep.file(about.id, path, content);
    this.setAbout(about);
  }

  rename(name: string) {
    if (this.about && name.trim()) this.setAbout({ ...this.about, name: name.trim().slice(0, 80) });
  }

  duplicate() {
    if (this.about) this.create(this.about.name, this.files);
  }

  async remove(id: string) {
    this.projects = this.projects.filter((project) => project.id !== id);
    this.tell({ project: id, about: null });
    if (this.about?.id === id) await this.openAnother();
    this.changed();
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

  /** Someone typed in a file. The path comes from the editor's own text, never from what's on screen. */
  type(project: string, path: string, content: string) {
    if (this.about?.id !== project || !this.files.has(path)) return;
    (this.files as Map<string, Content>).set(path, content);
    this.store(path, content);
    for (const listener of this.texts) listener(path, false);
  }

  /** Adds or replaces files. Returns the ones that don't fit. */
  add(added: Files): string[] {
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
    for (const path of added.keys()) for (const listener of this.texts) listener(path, true);
    return left;
  }

  move(from: string, to: string) {
    const changes = moves(this.files, from, to);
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
    this.others?.postMessage(news);
  }

  private hear(news: Heard) {
    if ("about" in news) {
      const { about } = news;
      const mine = this.projects.find(({ id }) => id === news.project);
      this.projects = this.projects.filter(({ id }) => id !== news.project);
      // Each tab keeps its own open files. The name is shared.
      if (about) this.projects.push(mine ? { ...mine, name: about.name } : about);
      this.projects.sort((a, b) => b.opened - a.opened);
      if (this.about?.id === news.project) {
        if (about) this.about = { ...this.about, name: about.name };
        else void this.openAnother();
      }
    } else if (this.about?.id === news.project) {
      const files = new Map(this.files);
      if (news.content === null) {
        files.delete(news.path);
        const tabs = this.about.tabs.filter((path) => path !== news.path);
        this.about = { ...this.about, tabs, active: this.about.active === news.path ? (tabs[0] ?? null) : this.about.active };
      } else files.set(news.path, news.content);
      this.files = files;
      for (const listener of this.texts) listener(news.path, true);
    } else return;
    this.changed();
  }
}
