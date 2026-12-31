import type { PyodideInterface } from "pyodide";
import type { Start } from "../../../project/say.ts";
import { ask, say } from "./talk.ts";

declare const PYTHON: string;

const home = "/project/";
let ready: Promise<PyodideInterface> | null = null;

/** Python takes a moment to start, so one is kept ready for the next run. */
export function warmPython(): Promise<PyodideInterface> {
  ready ??= (async () => {
    // Python refuses plain workers, which it recognises by this function. Ours loads modules just as well.
    Object.assign(self, { importScripts: undefined });
    const folder = new URL(`/python/${PYTHON}/`, self.location.origin === "null" ? import.meta.url : self.location.origin).href;
    const { loadPyodide } = (await import(/* @vite-ignore */ `${folder}pyodide.mjs`)) as typeof import("pyodide");
    return loadPyodide({
      indexURL: folder,
      packageBaseUrl: `https://cdn.jsdelivr.net/pyodide/v${PYTHON}/full/`,
      env: { HOME: "/home/pyodide", PYTHONUNBUFFERED: "1", PYTHONDONTWRITEBYTECODE: "1" },
    });
  })();
  return ready;
}

const runner = `
import os, runpy, sys, traceback
def _devbox(path, home):
    os.chdir(home)
    sys.path.insert(0, os.path.dirname(home + path))
    sys.argv = [path]
    try:
        runpy.run_path(home + path, run_name="__main__")
        return True
    except SystemExit as stop:
        if isinstance(stop.code, str):
            print(stop.code, file=sys.stderr)
        return not stop.code
    except BaseException as error:
        seen = set()
        def own(one):
            while one is not None and id(one) not in seen:
                seen.add(id(one))
                tb = one.__traceback__
                while tb is not None and not tb.tb_frame.f_code.co_filename.startswith(home):
                    tb = tb.tb_next
                one.__traceback__ = tb
                own(one.__cause__)
                one = one.__context__
        own(error)
        traceback.print_exception(error)
        return False
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
_devbox
`;

export async function runPy({ path, files, input }: Start): Promise<boolean> {
  say({ kind: "loading", what: "Python" });
  const py = await warmPython();
  for (const [name, content] of files) {
    const at = home + name;
    py.FS.mkdirTree(at.slice(0, at.lastIndexOf("/")));
    py.FS.writeFile(at, content);
  }
  const sources = [...files].filter(([name]) => name.endsWith(".py")).map(([, text]) => String(text));
  let missing = "";
  for (const source of sources) {
    try {
      await py.loadPackagesFromImports(source, {
        messageCallback: (text) => text.startsWith("Loading ") && say({ kind: "loading", what: text.slice(8) }),
        errorCallback: (text) => (missing = text),
      });
    } catch (error) {
      missing = String(error);
    }
  }
  if (missing) say({ kind: "warn", text: "A package couldn't be downloaded. Check your internet connection.\n" });
  const printer = (kind: "out" | "err") => {
    const decoder = new TextDecoder();
    return {
      write: (bytes: Uint8Array) => {
        const text = decoder.decode(bytes, { stream: true }).replaceAll(home, "");
        if (text) say({ kind, text });
        return bytes.length;
      },
    };
  };
  py.setStdout(printer("out"));
  py.setStderr(printer("err"));
  let rest = new Uint8Array();
  py.setStdin({
    read: (into: Uint8Array) => {
      if (!rest.length) rest = new TextEncoder().encode(`${ask(input)}\n`);
      const part = rest.subarray(0, into.length);
      into.set(part);
      rest = rest.subarray(part.length);
      return part.length;
    },
  });
  say({ kind: "started" });
  const run = py.runPython(runner) as ((path: string, home: string) => boolean) & { callPromising: (path: string, home: string) => Promise<boolean> };
  // asyncio.run() needs a browser that can pause WebAssembly. Everything else works without.
  return "Suspending" in WebAssembly ? run.callPromising(path, home) : run(path, home);
}
