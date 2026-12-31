import { compile, Mistake } from "../../../project/compile.ts";
import { resolve } from "../../../project/files.ts";
import type { Start } from "../../../project/say.ts";
import { makeShow } from "../../../project/show.ts";
import { findModule } from "../../../project/what-runs.ts";
import { ask, flush, say } from "./talk.ts";

const node = new Set("assert buffer child_process cluster crypto dns events fs http http2 https net os path process readline stream timers tls tty url util v8 vm worker_threads zlib".split(" "));
const mark = "devbox/"; // so that our own files stand out in a list of calls

type Module = { exports: unknown };

export async function runJs({ path, files, input }: Start): Promise<boolean> {
  const { line, table, show } = makeShow();
  const print = (kind: "out" | "err" | "warn") => (...values: unknown[]) => say({ kind, text: told(line(values)) + "\n" });
  const counts = new Map<string, number>();
  const clocks = new Map<string, number>();
  // Safari doesn't say where a mistake is in code that has a name but no address. There, each file gets an address.
  const addresses = new Map<string, string>();
  // eslint-disable-next-line no-eval
  const names = String((0, eval)(`(() => new Error("").stack)\n//# sourceURL=${mark}try`)()).includes(mark);
  const told = (text: string) => {
    for (const [address, at] of addresses) text = text.replaceAll(address, mark + encodeURI(at));
    return tidy(text);
  };
  const report = (error: unknown) => {
    if (error instanceof Mistake) say({ kind: "err", text: `${error.path}:${error.line}\nSyntaxError: ${error.message}\n` });
    else say({ kind: "err", text: told(error instanceof Error ? show(error) : `Uncaught ${show(error)}`) + hint(error) + "\n" });
  };

  // How the program knows it's done: its own code has finished, and no timer or request is left.
  let left = 1;
  let ok = true;
  let end = (_ok: boolean) => {};
  const finished = new Promise<boolean>((done) => (end = done));
  const less = () => {
    if (--left === 0) realTimeout(() => left === 0 && (flush(), end(ok)), 0);
  };
  const fail = (error: unknown) => {
    ok = false;
    report(error);
  };
  const realTimeout = self.setTimeout.bind(self);
  const realInterval = self.setInterval.bind(self);
  const realClear = self.clearTimeout.bind(self);
  const realFetch = self.fetch.bind(self);
  const timers = new Set<number>();
  const drop = (id?: number) => {
    realClear(id);
    if (id !== undefined && timers.delete(id)) less();
  };
  const call = (what: unknown, args: unknown[]) => {
    try {
      if (typeof what === "function") what(...args);
    } catch (error) {
      fail(error);
    }
  };
  Object.assign(self, {
    console: {
      ...console, log: print("out"), info: print("out"), debug: print("out"), warn: print("warn"), error: print("err"), dir: (value: unknown) => print("out")(value),
      trace: print("out"), group: print("out"), groupCollapsed: print("out"), groupEnd() {}, clear() {},
      assert: (fine: unknown, ...values: unknown[]) => fine || print("err")("Assertion failed", ...values),
      table: (data: unknown) => {
        const found = table(data);
        if (found) say({ kind: "table", ...found });
        else print("out")(data);
      },
      count: (label = "default") => (counts.set(label, (counts.get(label) ?? 0) + 1), print("out")(`${label}: ${counts.get(label)}`)),
      time: (label = "default") => clocks.set(label, performance.now()),
      timeEnd: (label = "default") => print("out")(`${label}: ${(performance.now() - (clocks.get(label) ?? NaN)).toFixed(1)} ms`),
    },
    prompt: (question = "") => {
      if (question) say({ kind: "out", text: `${question} ` });
      return ask(input);
    },
    alert: (text: unknown = "") => print("out")(text),
    setTimeout: (what: unknown, wait?: number, ...args: unknown[]) => {
      left++;
      const id = realTimeout(() => {
        call(what, args);
        if (timers.delete(id)) less();
      }, wait);
      timers.add(id);
      return id;
    },
    setInterval: (what: unknown, wait?: number, ...args: unknown[]) => {
      left++;
      const id = realInterval(() => call(what, args), wait);
      timers.add(id);
      return id;
    },
    clearTimeout: drop,
    clearInterval: drop,
    fetch: async (what: RequestInfo | URL, how?: RequestInit) => {
      left++;
      try {
        const own = typeof what === "string" ? resolve(path, what) : null;
        if (own && files.has(own)) return new Response(files.get(own) as BodyInit);
        return await realFetch(what, how);
      } finally {
        realTimeout(less, 0); // lets the program act on the answer first
      }
    },
  });
  self.addEventListener("unhandledrejection", (event) => {
    event.preventDefault();
    fail(event.reason);
  });
  self.addEventListener("error", (event) => {
    event.preventDefault();
    fail(event.error ?? event.message);
  });

  // Every import is compiled first, so packages can load before the program starts.
  const compiled = new Map<string, string>();
  const packages = new Map<string, unknown>();
  const visit = (at: string) => {
    if (compiled.has(at) || at.endsWith(".json")) return;
    compiled.set(at, "");
    const { code, imports } = compile(at, String(files.get(at)), { modules: "require", guard: false, await: at === path });
    compiled.set(at, code);
    for (const wanted of imports) {
      if (/^\.{0,2}\//.test(wanted)) {
        const found = findModule(files, resolve(at, wanted) ?? "");
        if (found) visit(found);
      } else packages.set(wanted, null);
    }
  };
  try {
    visit(path);
    await Promise.all([...packages.keys()].map(async (name) => {
      const plain = name.replace(/^node:/, "").split("/")[0]!;
      if (node.has(plain)) throw new Error(`"${name}" is part of Node.js, which isn't here. This program runs in your browser.`);
      say({ kind: "loading", what: name });
      const address = /^https?:/.test(name) ? name : `https://esm.sh/${name.replace(/^npm:/, "")}`;
      try {
        const found = (await import(/* @vite-ignore */ address)) as Record<string, unknown>;
        packages.set(name, { ...found, default: found.default ?? found, __esModule: true });
      } catch {
        throw new Error(`Couldn't load the package "${name}" from esm.sh. Check its name and your internet connection.`);
      }
    }));
    say({ kind: "started" });

    const modules = new Map<string, Module>();
    const load = (at: string): unknown => {
      const known = modules.get(at);
      if (known) return known.exports;
      const module: Module = { exports: {} };
      modules.set(at, module);
      if (at.endsWith(".json")) module.exports = JSON.parse(String(files.get(at)));
      else void wrap(at, false)(module, module.exports, requireFrom(at));
      return module.exports;
    };
    const requireFrom = (from: string) => (wanted: string) => {
      if (packages.has(wanted)) return packages.get(wanted);
      const found = findModule(files, resolve(from, wanted) ?? "");
      if (!found) throw new Error(`${from} imports "${wanted}", but there's no such file in this project`);
      return load(found);
    };
    // The code starts on the first line and has its own name, so line numbers in errors are right.
    type Wrapped = (...args: unknown[]) => unknown;
    const wrap = (at: string, wait: boolean): Wrapped => {
      const code = `(${wait ? "async " : ""}function(module,exports,require){${compiled.get(at)}\n})`;
      // eslint-disable-next-line no-eval -- running the visitor's code is what this worker is for
      if (names) return (0, eval)(`${code}\n//# sourceURL=${mark}${encodeURI(at)}`) as Wrapped;
      const address = URL.createObjectURL(new Blob([`self.wrapped=${code}`], { type: "text/javascript" }));
      addresses.set(address, at);
      (self as unknown as { importScripts: (address: string) => void }).importScripts(address);
      const { wrapped } = self as unknown as { wrapped: Wrapped };
      delete (self as { wrapped?: Wrapped }).wrapped;
      return wrapped;
    };
    const main: Module = { exports: {} };
    modules.set(path, main);
    await wrap(path, true)(main, main.exports, requireFrom(path));
  } catch (error) {
    fail(error);
  }
  less();
  return finished;
}

/** Keeps the lines about the visitor's own files, and leaves out how DevBox called them. */
export function tidy(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^\s+at .*(blob:|\/assets\/|node:|\[native code\]|<anonymous>\)?$)/.test(line) && !/^[^\n]*@(blob:|https?:\/\/[^ ]*\/assets\/)/.test(line))
    .map((line) => line.replaceAll(mark, "").replace(/^(\s+at )(?:async )?eval \(([^)]+)\)$/, "$1$2"))
    .join("\n");
}

function hint(error: unknown): string {
  if (error instanceof ReferenceError && /\b(document|window)\b/.test(error.message))
    return "\nThis file ran on its own, without a page. To use the page, load the file from an HTML file with a <script> tag.";
  return "";
}
