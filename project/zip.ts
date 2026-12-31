import { strToU8, unzipSync, zipSync } from "fflate";
import { freeName, limits, read, wrongWith, type Content, type Files } from "./files.ts";

export function pack(files: Files): Uint8Array<ArrayBuffer> {
  return zipSync(Object.fromEntries([...files].map(([path, content]) => [path, typeof content === "string" ? strToU8(content) : content]))) as Uint8Array<ArrayBuffer>;
}

export type Unpacked = { files: Map<string, Content>; left: string[] };

/** Folders that tools fill, which a project doesn't need. */
export const skipped = (path: string) => /(^|\/)(node_modules|\.git|__MACOSX|\.DS_Store|__pycache__|\.venv)(\/|$)/.test(path);

/** Leaves out what a project doesn't need, and says what it left out because of a limit. */
export function unpack(bytes: Uint8Array): Unpacked {
  let count = 0;
  let total = 0;
  const left: string[] = [];
  const found = unzipSync(bytes, {
    filter: ({ name, originalSize }) => {
      if (name.endsWith("/") || skipped(name)) return false;
      if (originalSize > limits.file || count >= limits.files || total + originalSize > limits.project) {
        left.push(name);
        return false;
      }
      count++;
      total += originalSize;
      return true;
    },
  });
  return { files: gather(Object.entries(found), left), left };
}

/** Puts files in a project. One folder around everything is taken off, as zip files from GitHub have one. */
export function gather(entries: [string, Uint8Array][], left: string[], unwrap = true): Map<string, Content> {
  const first = entries[0]?.[0].split("/")[0] + "/";
  const wrapped = unwrap && entries.length > 0 && entries.every(([path]) => path.startsWith(first));
  const files = new Map<string, Content>();
  for (const [name, bytes] of entries) {
    const path = wrapped ? name.slice(first.length) : name;
    if (wrongWith(path, files)) left.push(name);
    else files.set(freeName(path, (other) => files.has(other)), read(bytes));
  }
  return files;
}
