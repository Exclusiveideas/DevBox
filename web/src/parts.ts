import sqlite from "sql.js/dist/sql-wasm-browser.wasm?url";
import worker from "./box/worker.ts?worker&url";

declare const PYTHON: string;

// The programs' frame has no address of its own, and browsers don't keep what such a frame
// downloads: every run would fetch all of Python again. So this page fetches the parts, which
// the browser does keep, and hands them in. Whoever asks may be a visitor's program, so
// only these names work.

const python = new Set(["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "pyodide-lock.json", "python_stdlib.zip"]);

export type Wanted = { id: number; name: string; integrity?: string };
export type Part = { id: number; body: ArrayBuffer | null };

export function addressOf(name: string): string | null {
  if (name === "sqlite.wasm") return sqlite;
  const [, folder, file] = /^(python|packages)\/([\w][\w.+-]*)$/.exec(name) ?? [];
  if (folder === "python" && python.has(file!)) return `/python/${PYTHON}/${file}`;
  if (folder === "packages") return `https://cdn.jsdelivr.net/pyodide/v${PYTHON}/full/${file}`;
  return null;
}

async function get(address: string, integrity = ""): Promise<Response> {
  for (let tries = 2; ; tries--) {
    try {
      const res = await fetch(address, { integrity });
      if (res.ok) return res;
      throw new Error(String(res.status));
    } catch (error) {
      if (!tries) throw error;
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}

let code: Promise<string> | null = null;

/** The program that runs in each worker. */
export function workerCode(): Promise<string> {
  code ??= get(worker).then((res) => res.text());
  code.catch(() => (code = null)); // so the next run tries again
  return code;
}

/** Answers one worker's requests. */
export function serve(port: MessagePort) {
  port.onmessage = async ({ data }: MessageEvent<Wanted>) => {
    const address = typeof data?.name === "string" ? addressOf(data.name) : null;
    const body = address ? await get(address, String(data.integrity ?? "")).then((res) => res.arrayBuffer()).catch(() => null) : null;
    port.postMessage({ id: data?.id, body } satisfies Part, body ? [body] : []);
  };
}
