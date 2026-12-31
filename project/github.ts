import { limits } from "./files.ts";
import { skipped } from "./zip.ts";

/** A public project on GitHub, or one folder of it. `rest` is what follows /tree/: a branch, and perhaps a folder. */
export type Place = { owner: string; name: string; rest: string[] };

/** Reads what people paste: a link to a project, to a folder in it, or just "owner/project". */
export function placeOf(text: string): Place | null {
  const path = text.trim().replace(/[?#].*$/, "").replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "").replace(/^\/|\/$/g, "");
  const [owner, name = "", how, ...rest] = path.split("/");
  const project = name.replace(/\.git$/, "");
  if (!owner || !/^[a-z\d](?:-?[a-z\d])*$/i.test(owner) || !/^[\w.-]+$/.test(project) || /^\.+$/.test(project)) return null;
  if (how !== undefined && how !== "tree" && how !== "blob") return null;
  let parts: string[];
  try {
    parts = rest.map(decodeURIComponent);
  } catch {
    return null;
  }
  // A link to one file opens the folder it's in.
  if (how === "blob" && parts.length > 1) parts.pop();
  return parts.some((part) => !part || part === "." || part === "..") ? null : { owner, name: project, rest: parts };
}

export const linkTo = ({ owner, name, rest }: Place) => ["", "g", owner, name, ...(rest.length ? ["tree", ...rest.map(encodeURIComponent)] : [])].join("/");

/** A branch can have slashes in its name, so "a/b/c" is a branch and a folder in one of several ways. The likeliest comes first. */
export function readings(rest: string[]): { branch: string; folder: string }[] {
  if (!rest.length) return [{ branch: "HEAD", folder: "" }];
  return rest.slice(0, 3).map((_, n) => ({ branch: rest.slice(0, n + 1).join("/"), folder: rest.slice(n + 1).map((part) => `${part}/`).join("") }));
}

export type Entry = { path: string; type: string; size?: number };

/** What of it goes in a project. Files near the top come first, as those are the ones that matter when not all fit. */
export function choose(tree: Entry[], folder: string): { files: { from: string; path: string }[]; left: string[] } {
  const depth = (path: string) => path.split("/").length;
  const wanted = tree.filter(({ path, type }) => type === "blob" && path.startsWith(folder) && !skipped(path)).sort((a, b) => depth(a.path) - depth(b.path));
  const files: { from: string; path: string }[] = [];
  const left: string[] = [];
  let total = 0;
  for (const { path: from, size = 0 } of wanted) {
    const path = from.slice(folder.length);
    if (files.length >= limits.files || size > limits.file || total + size > limits.project) left.push(path);
    else {
      files.push({ from, path });
      total += size;
    }
  }
  return { files, left };
}
