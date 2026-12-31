import { isSay, type Entry, type Say, type Start } from "../../project/say.ts";
import type { Wrong } from "../../project/wrong.ts";
import { kindOf, type Target } from "../../project/what-runs.ts";
import { buildPage } from "./page.ts";
import { serve, workerCode } from "./parts.ts";
import type { Workspace } from "./workspace.ts";

export type State = "idle" | "loading" | "running" | "asking" | "live";

/** How long a program may be silent before we say so. */
const patience = 5000;
const most = { entries: 1500, weight: 200_000 };
/** How hard a text is to draw. A line costs something, however short it is. */
const weigh = (text: string) => {
  let weight = text.length;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) weight += 24;
  return weight;
};

/** Runs the project's programs and pages, and keeps what they print. */
export class Runner {
  state: State = "idle";
  loading = "";
  /** It's taking a while, so it's worth saying why. */
  slow = false;
  /** The program has run for a while without a word, so it may never end. */
  silent = false;
  target: Target | null = null;
  ok = true;
  entries: Entry[] = [];
  /** The page to show. A new number means a new page, even if its text is the same. */
  page: { id: number; html: string } | null = null;
  took: number | null = null;
  version = 0;

  private frame: HTMLIFrameElement | null = null;
  private ready: Promise<void> | null = null;
  private filled = false;
  private run = 0;
  private nextId = 1;
  private size = 0;
  private began = 0;
  private askAt = "";
  private kept = new Map<string, Record<string, string>>();
  private seen = new Set<() => void>();
  private drawing = false;
  private drawn = 0;
  private readonly work: Workspace;

  constructor(work: Workspace) {
    this.work = work;
    addEventListener("message", this.hear);
  }

  subscribe = (listener: () => void) => {
    this.seen.add(listener);
    return () => void this.seen.delete(listener);
  };

  /** Many lines can arrive in a moment, so they're drawn together. The rest of the time is for clicks, such as Stop. */
  private changed() {
    if (this.drawing) return;
    this.drawing = true;
    const draw = () => {
      if (!this.drawing) return;
      this.drawing = false;
      this.drawn = performance.now();
      this.version++;
      for (const listener of this.seen) listener();
    };
    // A browser gives no frames to a tab that's hidden, but others may be reading this result.
    const next = () => {
      const frame = requestAnimationFrame(() => (clearTimeout(late), draw()));
      const late = setTimeout(() => (cancelAnimationFrame(frame), draw()), 200);
    };
    const soon = this.drawn + 80 - performance.now();
    if (soon > 0) setTimeout(next, soon);
    else next();
  }

  /** Goes up with each run. */
  get count() {
    return this.run;
  }
  get busy() {
    return this.state !== "idle" && this.state !== "live";
  }

  start(target: Target, quiet = false) {
    this.halt();
    this.run++;
    this.target = target;
    this.ok = true;
    this.took = null;
    this.clear();
    this.began = performance.now();
    if (target.kind === "page") {
      this.showPage(target.path);
      return;
    }
    this.page = null;
    this.state = "loading";
    this.loading = "";
    this.slow = false;
    const start: Start = {
      kind: target.kind, path: target.path, files: new Map(this.work.files), input: `${location.origin}/input`,
    };
    const run = this.run;
    void this.box().then(() => {
      if (run === this.run) this.frame!.contentWindow!.postMessage({ run, start }, "*");
    }, () => {
      if (run !== this.run) return;
      this.take({ kind: "err", text: "A part of DevBox couldn't be downloaded. Check your internet connection, then run it again.\n" });
      this.take({ kind: "end", ok: false });
    });
    setTimeout(() => {
      if (run !== this.run || this.state !== "loading") return;
      this.slow = true;
      this.changed();
    }, 2500);
    if (!quiet) this.changed();
  }

  /** Gets Python or SQLite ready while the visitor is still reading. */
  warm(kind: Start["kind"]) {
    if (this.busy) return;
    void this.box().then(() => {
      if (!this.busy) this.frame!.contentWindow!.postMessage({ warm: kind }, "*");
    }, () => {}); // the run itself will say what's wrong
  }

  stop() {
    if (!this.busy && this.state !== "live") return;
    const page = this.state === "live";
    this.halt();
    this.run++;
    this.page = null;
    this.state = "idle";
    this.ok = true;
    this.add({ kind: "note", text: "Stopped." });
    if (!page && this.target?.kind === "py") this.warm("py");
  }

  /** Forgets everything, as when another project opens. */
  reset() {
    this.halt();
    this.run++;
    this.state = "idle";
    this.target = null;
    this.page = null;
    this.took = null;
    this.clear();
  }

  clear() {
    this.entries = [];
    this.size = 0;
    this.changed();
  }

  answer(line: string) {
    if (this.state !== "asking") return;
    this.state = "running";
    this.add({ kind: "in", text: line });
    this.listen();
    const at = this.askAt;
    const send = (tries: number): Promise<unknown> =>
      fetch(at, { method: "POST", body: line }).then((res) => {
        if (!res.ok) throw new Error(String(res.status));
      }).catch(() => (tries > 0 ? new Promise((done) => setTimeout(done, 1000)).then(() => send(tries - 1)) : this.lost()));
    void send(15);
  }

  private lost() {
    this.stop();
    this.add({ kind: "err", text: "DevBox couldn't pass on what you typed. Check your internet connection." });
  }

  private showPage(path: string) {
    const { html, mistakes } = buildPage(this.work.files, path, this.kept.get(this.work.about!.id) ?? {});
    this.page = { id: this.run, html };
    this.state = "live";
    this.target = { path, kind: "page" };
    for (const { path: at, line, message } of mistakes) this.add({ kind: "err", text: `${at}:${line}\n${message}\n` });
    this.changed();
  }

  /**
   * Asks Python itself whether it can read a file, without running it. The answer goes to `onPython`,
   * and it only comes once Python is ready.
   */
  check(path: string, source: string) {
    this.checks++;
    const check = { id: this.checks, path, source };
    void this.box().then(() => {
      if (check.id !== this.checks) return;
      this.frame!.contentWindow!.postMessage({ check }, "*");
      if (!this.busy) this.warm("py");
    }, () => {});
  }
  private checks = 0;
  onPython: (path: string, source: string, wrong: Wrong | null) => void = () => {};

  /** Waits for the program to say something. */
  private listen() {
    clearTimeout(this.silence);
    this.silent = false;
    if (this.state !== "running") return;
    this.silence = window.setTimeout(() => {
      this.silent = this.state === "running";
      this.changed();
    }, patience);
  }
  private silence = 0;

  private halt() {
    clearTimeout(this.silence);
    this.silent = false;
    this.frame?.contentWindow?.postMessage({ stop: true }, "*");
  }

  private async box(): Promise<void> {
    const [code] = await Promise.all([workerCode(), this.open()]);
    if (this.filled) return;
    this.filled = true;
    this.frame!.contentWindow!.postMessage({ code }, "*");
  }

  private open(): Promise<void> {
    this.ready ??= new Promise((done) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.title = "Runs your programs";
      frame.hidden = true;
      frame.src = "/box.html";
      const ready = ({ source, data }: MessageEvent) => {
        if (source !== frame.contentWindow || !data?.ready) return;
        removeEventListener("message", ready);
        done();
      };
      addEventListener("message", ready);
      document.body.append(frame);
      this.frame = frame;
    });
    return this.ready;
  }

  /** The frame that shows the page tells us its window, so that no other page is heard. */
  pageWindow: () => Window | null = () => null;

  private hear = ({ source, data }: MessageEvent) => {
    if (typeof data !== "object" || data === null) return;
    if (source === this.frame?.contentWindow && data.parts instanceof MessagePort) return serve(data.parts);
    if (source === this.frame?.contentWindow && data.checked?.id === this.checks) {
      const { path, source: text, wrong } = data.checked;
      const known = typeof wrong?.message === "string" && Number.isInteger(wrong.line) ? { message: wrong.message.slice(0, 200), line: wrong.line, column: Number(wrong.column) || 1 } : null;
      return this.onPython(path, text, known);
    }
    if (!isSay(data.say)) return;
    if (source === this.frame?.contentWindow) {
      if (data.run === this.run && this.busy) this.take(data.say);
    } else if (source && source === this.pageWindow() && this.state === "live") this.take(data.say);
  };

  private take(say: Say) {
    switch (say.kind) {
      case "loading":
        this.loading = say.what;
        this.state = "loading";
        break;
      case "started":
        this.state = "running";
        this.began = performance.now();
        this.listen();
        break;
      case "ask":
        if (!say.at.startsWith(`${location.origin}/input/`)) return;
        this.askAt = say.at;
        this.state = "asking";
        this.listen();
        break;
      case "keep": {
        const id = this.work.about!.id;
        const values = { ...this.kept.get(id) };
        if (say.value === null) delete values[say.key];
        else values[say.key] = say.value;
        this.kept.set(id, values);
        return;
      }
      case "go":
        if (this.state !== "live") return;
        if (this.work.files.has(say.to) && kindOf(say.to) === "page") {
          this.run++;
          this.showPage(say.to);
        } else this.add({ kind: "warn", text: `${this.target!.path} links to "${say.to}", but there's no such page in this project.` });
        break;
      case "end":
        this.state = "idle";
        this.listen();
        this.ok = say.ok;
        this.took = performance.now() - this.began;
        if (this.target?.kind === "py") this.warm("py");
        break;
      default:
        if (this.state === "live" && say.kind === "err") this.ok = false;
        this.add(say);
        return;
    }
    this.changed();
  }

  private add(entry: Entry extends infer E ? (E extends Entry ? Omit<E, "id"> : never) : never) {
    const last = this.entries.at(-1);
    if (last && "text" in last && "text" in entry && last.kind === entry.kind && last.kind !== "note" && last.kind !== "in" && last.text.length < 10_000)
      this.entries = [...this.entries.slice(0, -1), { ...last, text: last.text + entry.text }];
    else this.entries = [...this.entries, { ...entry, id: this.nextId++ } as Entry];
    this.size += "text" in entry ? weigh(entry.text) : 0;
    this.listen();
    while (this.entries.length > most.entries || (this.size > most.weight && this.entries.length > 1)) {
      const [gone, ...rest] = this.entries;
      this.size -= gone && "text" in gone ? weigh(gone.text) : 0;
      this.entries = rest;
    }
    this.changed();
  }
}
