import { compile, Mistake } from "../../project/compile.ts";
import { endingOf, resolve, type Files } from "../../project/files.ts";
import { makeShow } from "../../project/show.ts";
import { findModule } from "../../project/what-runs.ts";

// Builds one HTML document out of the project's files. Every file it uses goes inside,
// because the page runs in a sandbox that has no server to ask.

const types: Record<string, string> = {
  css: "text/css", js: "text/javascript", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", webp: "image/webp", ico: "image/x-icon", mp3: "audio/mpeg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", txt: "text/plain", html: "text/html",
};

function dataUrl(content: string | Uint8Array, type: string): string {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  let text = "";
  for (let at = 0; at < bytes.length; at += 30_000) text += String.fromCharCode(...bytes.subarray(at, at + 30_000));
  return `data:${type};base64,${btoa(text)}`;
}
/** A script that says which file it is. Safari goes by the address, and not by a sourceURL. */
const scriptUrl = (at: string, code: string) => dataUrl(`${code}\n//# sourceURL=${encodeURI(at)}`, `text/javascript;file=${encodeURIComponent(at)}`);

const typeOf = (path: string) => types[endingOf(path)] ?? "application/octet-stream";
const isScript = (path: string) => /^([cm]?[jt]s|[jt]sx)$/.test(endingOf(path));

export type Page = { html: string; mistakes: Mistake[] };

export function buildPage(files: Files, path: string, kept: Record<string, string>): Page {
  const mistakes: Mistake[] = [];
  const html = String(files.get(path));
  const fileUrl = (from: string, link: string) => {
    const found = resolve(from, link);
    return found && files.has(found) ? dataUrl(files.get(found)!, typeOf(found)) : null;
  };

  // Styles: url(...) and @import point at other files.
  const styles = (at: string, text: string, above: string[] = []): string =>
    text
      .replace(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)["']?\s*\)?([^;]*);/gi, (all, link: string, media: string) => {
        const found = resolve(at, link);
        const next = found && files.get(found);
        if (typeof next !== "string" || above.includes(found!)) return all;
        return `@import url("${dataUrl(styles(found!, next, [...above, at]), "text/css")}")${media};`;
      })
      .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (all, _quote, link: string) => {
        const url = fileUrl(at, link);
        return url ? `url("${url}")` : all;
      });

  // Scripts: each file becomes a module with its own short name, and a list says where each name is.
  const modules: Record<string, string> = {};
  const script = (at: string, text: string, isModule: boolean): string => {
    try {
      const { code, imports } = compile(at.replace(/\.html?$/i, ".js"), text, { modules: "keep", guard: true });
      return link(at, code, imports);
    } catch (error) {
      if (!(error instanceof Mistake)) throw error;
      // Old scripts may use things that modules can't. Then the browser is the judge.
      if (!isModule && !/tsx?$|jsx$/.test(at) && runsAsScript(text)) return text;
      if (!mistakes.some((one) => one.path === error.path && one.line === error.line)) mistakes.push(error);
      return "";
    }
  };
  const link = (at: string, code: string, imports: string[]) => {
    let result = code;
    for (const wanted of imports) {
      let next: string;
      if (/^\.{0,2}\//.test(wanted)) {
        const found = findModule(files, resolve(at, wanted) ?? "");
        if (!found) {
          mistakes.push(new Mistake(`This imports "${wanted}", but there's no such file in the project`, at, lineOf(code, wanted)));
          continue;
        }
        next = `devbox:/${found}`;
        module(found);
      } else if (/^[a-z]+:/i.test(wanted)) continue;
      else next = `https://esm.sh/${wanted}`;
      result = result.replaceAll(new RegExp(`((?:from|import)\\s*\\(?\\s*)(["'])${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\2`, "g"), (_all, start: string) => start + JSON.stringify(next));
    }
    return result;
  };
  const module = (at: string) => {
    const name = `devbox:/${at}`;
    if (name in modules) return;
    modules[name] = "";
    const text = files.get(at)!;
    if (at.endsWith(".json")) modules[name] = dataUrl(`export default ${String(text)}`, "text/javascript");
    else if (at.endsWith(".css")) modules[name] = dataUrl(`const style = document.createElement("style"); style.textContent = ${JSON.stringify(styles(at, String(text)))}; document.head.append(style);`, "text/javascript");
    else modules[name] = scriptUrl(at, script(at, String(text), true));
  };

  const attribute = (tag: string, name: string) => new RegExp(`(\\s${name}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  const swap = (tag: string, name: string, make: (link: string) => string | null) => {
    const found = attribute(tag, name);
    if (!found) return tag;
    const url = make(found[2] ?? found[3] ?? found[4] ?? "");
    return url === null ? tag : tag.replace(found[0], () => `${found[1]}"${url}"`);
  };

  // The document keeps its lines, so that line numbers in errors stay right.
  let body = html.replace(/<!--[\s\S]*?-->|(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)|(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)|<(?:link|img|source|video|audio|image|input|iframe|embed)\b[^>]*>/gi,
    (all, open: string | undefined, text: string, close: string, styleOpen: string | undefined, css: string, styleClose: string, at: number) => {
      if (open) {
        const type = attribute(open, "type");
        const kind = type?.[2] ?? type?.[3] ?? type?.[4] ?? "";
        const isModule = kind.toLowerCase() === "module";
        if (kind && !isModule && !/javascript|babel|typescript|jsx/i.test(kind)) return all;
        const src = attribute(open, "src");
        if (src) {
          const found = findModule(files, resolve(path, src[2] ?? src[3] ?? src[4] ?? "") ?? "");
          if (!found || !isScript(found)) return all;
          const code = script(found, String(files.get(found)), isModule);
          const plain = isModule || !/babel|typescript|jsx/i.test(kind) ? open : swap(open, "type", () => "text/javascript");
          return swap(plain, "src", () => scriptUrl(found, code)) + text + close;
        }
        if (!text.trim()) return all;
        const before = html.slice(0, at + open.length).split("\n").length - 1;
        // As a file of its own, with the lines above it, it has the right line numbers in every browser.
        const code = script(path, "\n".repeat(before) + text, isModule);
        const bare = isModule ? open : swap(open, "type", () => "text/javascript");
        return bare.replace(/>$/, () => ` src="${scriptUrl(path, code)}">`) + "\n".repeat(text.split("\n").length - 1) + close;
      }
      if (styleOpen) return styleOpen + styles(path, css) + styleClose;
      if (/^<link/i.test(all))
        return swap(all, "href", (link) => {
          const found = resolve(path, link);
          const next = found && files.get(found);
          if (typeof next === "string" && endingOf(found!) === "css") return dataUrl(styles(found!, next), "text/css");
          return fileUrl(path, link);
        });
      if (all.startsWith("<!--")) return all;
      return swap(swap(all, "src", (link) => fileUrl(path, link)), "poster", (link) => fileUrl(path, link));
    });

  const texts = Object.fromEntries([...files].filter(([at, content]) => !isScript(at) && content.length < 1_000_000).map(([at, content]) => [at, dataUrl(content, typeOf(at))]));
  // Only pages that fetch files need them all inside.
  const fetched = [...files.values()].some((content) => typeof content === "string" && /\bfetch\s*\(|XMLHttpRequest/.test(content)) ? texts : {};
  const settings = JSON.stringify({ path, kept, files: fetched });
  const first = `(${inPage.toString()})(${settings},(${makeShow.toString()})());document.currentScript.remove()`;
  const start =
    `<script src="${dataUrl(first, "text/javascript")}"></script>` +
    (Object.keys(modules).length ? `<script type="importmap">${JSON.stringify({ imports: modules })}</script>` : "");
  const doctype = /^\s*(<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(body)?.[0] ?? "";
  body = doctype + start + body.slice(doctype.length);
  return { html: body, mistakes };
}

const lineOf = (code: string, words: string) => code.slice(0, Math.max(0, code.indexOf(words))).split("\n").length;

function runsAsScript(text: string): boolean {
  try {
    compile("old.cjs", text, { modules: "require", guard: false, await: false });
    return true;
  } catch {
    return false;
  }
}

/** Runs first inside the page. It can't use anything from outside this function. */
function inPage(
  about: { path: string; kept: Record<string, string>; files: Record<string, string> },
  { line, table, show }: ReturnType<typeof makeShow>,
) {
  const up = window.parent;
  const post = (say: object) => up.postMessage({ page: true, say }, "*");
  const own = (link: string) => {
    if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(link)) return null;
    const parts = link.startsWith("/") ? [] : about.path.split("/").slice(0, -1);
    for (const part of link.split(/[?#]/)[0]!.split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    return decodeURIComponent(parts.join("/"));
  };
  let printed = 0;
  let since = 0;
  const print = (kind: string) => (...values: unknown[]) => {
    const now = performance.now();
    if (now - since > 1000) {
      since = now;
      printed = 0;
    }
    if (++printed > 500) return void (printed === 501 && post({ kind: "note", text: "The page printed too fast, so some lines were left out here." }));
    post({ kind, text: line(values) + "\n" });
  };
  Object.assign(console, {
    log: print("out"), info: print("out"), debug: print("out"), dir: print("out"), warn: print("warn"), error: print("err"), clear() {},
    table: (data: unknown) => {
      const found = table(data);
      if (found) post({ kind: "table", ...found });
      else print("out")(data);
    },
  });
  // Where Safari gives a script's whole address, its file's name is enough.
  const named = (text: string) => text.replace(/data:text\/javascript;file=([^;,]*);base64,[\w+/=]*/g, (_all, name: string) => encodeURI(decodeURIComponent(name)));
  const tidy = (text: string) =>
    named(text).split("\n").filter((one) => !/data:text|\/page\.html/.test(one) || !/^\s*(at |[^ ]*@)/.test(one)).join("\n");
  addEventListener("error", (event) => {
    if (event instanceof ErrorEvent) {
      // The place of an error is where the visitor's own code was, which may be further down the list of calls.
      const place = event.filename.startsWith("data:")
        ? /([^\s(@,;]+):(\d+):\d+\)?$/m.exec(named(String(event.error?.stack ?? "")).split("\n").filter((one) => !one.includes("data:text") && !one.includes("/page.html")).join("\n"))
        : null;
      const at = place?.[1] ?? (/\/page\.html|^about:|^$/.test(event.filename) ? about.path : named(event.filename));
      const lineNumber = place?.[2] ?? event.lineno;
      const text = event.error instanceof Error ? `${event.error.name}: ${event.error.message}` : event.error ? show(event.error) : event.message;
      post({ kind: "err", text: `${lineNumber ? `${decodeURI(at)}:${lineNumber}\n` : ""}${text}\n` });
      return;
    }
    const what = (event as Event).target as (HTMLElement & { src?: string; href?: string }) | null;
    const link = what?.getAttribute?.("src") ?? what?.getAttribute?.("href");
    if (link && !link.startsWith("data:")) post({ kind: "warn", text: `${about.path} asks for "${link}", which couldn't be loaded.\n` });
  }, true);
  addEventListener("unhandledrejection", (event) => post({ kind: "err", text: `${tidy(show(event.reason))}\n` }));

  // A sandboxed page has no storage, so DevBox keeps it for as long as the project is open.
  const storage = (kept: Record<string, string>, save: boolean): Storage => {
    const values = new Map(Object.entries(kept));
    const tell = (key: string, value: string | null) => save && post({ kind: "keep", key, value });
    const methods = {
      getItem: (key: string) => values.get(String(key)) ?? null,
      setItem: (key: string, value: string) => (values.set(String(key), String(value)), tell(String(key), String(value))),
      removeItem: (key: string) => (values.delete(String(key)), tell(String(key), null)),
      clear: () => [...values.keys()].forEach((key) => methods.removeItem(key)),
      key: (at: number) => [...values.keys()][at] ?? null,
    };
    return new Proxy(methods as unknown as Storage, {
      get: (_, key) => (key in methods ? methods[key as keyof typeof methods] : key === "length" ? values.size : values.get(String(key))),
      set: (_, key, value: string) => (methods.setItem(String(key), value), true),
      deleteProperty: (_, key) => (methods.removeItem(String(key)), true),
      ownKeys: () => [...values.keys()],
      getOwnPropertyDescriptor: (_, key) => (values.has(String(key)) ? { configurable: true, enumerable: true, value: values.get(String(key)) } : undefined),
    });
  };
  Object.defineProperty(window, "localStorage", { value: storage(about.kept, true) });
  Object.defineProperty(window, "sessionStorage", { value: storage({}, false) });

  const realFetch = window.fetch.bind(window);
  window.fetch = async (what, how) => {
    const found = typeof what === "string" ? own(what) : null;
    if (found === null) return realFetch(what, how);
    return found in about.files ? realFetch(about.files[found]!) : new Response("There's no such file in this project", { status: 404 });
  };

  // Links to other pages of the project open them here.
  addEventListener("click", (event) => {
    const link = (event.target as Element | null)?.closest?.("a[href]");
    const href = link?.getAttribute("href") ?? "";
    if (!link || event.defaultPrevented) return;
    if (href.startsWith("#")) {
      event.preventDefault();
      document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView();
      return;
    }
    const to = own(href);
    if (to !== null) {
      event.preventDefault();
      post({ kind: "go", to });
    } else if (/^https?:/.test(href)) (link as HTMLAnchorElement).target = "_blank";
  });

  // A loop that never pauses would freeze the page, and DevBox with it in some browsers.
  let turns = 0;
  let fresh = performance.now();
  let waiting = false;
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    waiting = false;
    fresh = performance.now();
  };
  (window as unknown as { __turn: () => void }).__turn = () => {
    if (++turns & 1023) return;
    const now = performance.now();
    if (!waiting) {
      waiting = true;
      fresh = now;
      channel.port2.postMessage(0);
    } else if (now - fresh > 2500) {
      fresh = now;
      throw new Error("This loop ran for more than 2 seconds without a pause, so DevBox stopped it");
    }
  };
}
