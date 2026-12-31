import type { Files } from "./files.ts";

export type Hit = { path: string; line: number; column: number; before: string; match: string; after: string };
export type Found = { names: string[]; hits: Hit[]; more: boolean };

const most = 200;

/** Finds words in file names and in the text of every file. Capitals don't matter. */
export function search(files: Files, words: string): Found {
  const looking = words.toLowerCase();
  const found: Found = { names: [], hits: [], more: false };
  if (!looking.trim()) return found;
  for (const path of [...files.keys()].sort()) {
    if (path.toLowerCase().includes(looking)) found.names.push(path);
    const text = files.get(path)!;
    if (typeof text !== "string") continue;
    const lines = text.split("\n");
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n]!;
      const at = line.toLowerCase().indexOf(looking);
      if (at < 0) continue;
      if (found.hits.length === most) return { ...found, more: true };
      const from = at > 30 ? at - 24 : 0;
      found.hits.push({
        path, line: n + 1, column: at + 1,
        before: (from ? "…" : "") + line.slice(from, at).trimStart(),
        match: line.slice(at, at + looking.length),
        after: line.slice(at + looking.length, at + looking.length + 80),
      });
    }
  }
  return found;
}
