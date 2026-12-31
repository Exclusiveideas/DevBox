/** Text, or the bytes of something that isn't text, such as a picture. */
export type Content = string | Uint8Array;

/** Every file by its path, such as "pages/about.html". Folders exist because files are in them. */
export type Files = ReadonlyMap<string, Content>;

export const limits = { files: 500, file: 5_000_000, project: 30_000_000, path: 200 };

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
export const endingOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
export const sizeOf = (content: Content) => content.length;
export const same = (a: Content | undefined, b: Content | undefined) =>
  a === b || (typeof a === "object" && typeof b === "object" && a.length === b.length && a.every((byte, at) => byte === b[at]));

/** Returns what's wrong with a path in words for the person who typed it, or null. */
export function wrongWith(path: string, files: Files, except?: string): string | null {
  if (!path || path.endsWith("/")) return "Give the file a name";
  if (path.length > limits.path) return "That name is too long";
  // eslint-disable-next-line no-control-regex
  if (/[\\:*?"<>|\u0000-\u001f]/.test(path)) return 'A name can\'t have any of these: \\ : * ? " < > |';
  if (path.split("/").some((part) => !part.trim() || part === "." || part === "..")) return "That isn't a place a file can go";
  if (path !== except && files.has(path)) return `There's already a file called ${nameOf(path)} here`;
  for (const other of files.keys()) {
    if (other === except) continue;
    if (other.startsWith(path + "/")) return `${path} is already a folder`;
    if (path.startsWith(other + "/")) return `${other} is a file, so nothing can go inside it`;
  }
  return null;
}

/** The new path of everything that moves when a file or folder gets a new name. */
export function moves(files: Files, from: string, to: string): Map<string, string> {
  const result = new Map<string, string>();
  if (files.has(from)) result.set(from, to);
  else for (const path of files.keys()) if (path.startsWith(from + "/")) result.set(path, to + path.slice(from.length));
  return result;
}

export const inside = (files: Files, place: string) =>
  files.has(place) ? [place] : [...files.keys()].filter((path) => path.startsWith(place + "/"));

/** A name that's still free: "note.md", then "note 2.md". */
export function freeName(path: string, taken: (path: string) => boolean): string {
  if (!taken(path)) return path;
  const ending = endingOf(path);
  const start = ending ? path.slice(0, -ending.length - 1) : path;
  for (let n = 2; ; n++) {
    const next = `${start} ${n}${ending ? "." + ending : ""}`;
    if (!taken(next)) return next;
  }
}

export type Row = { path: string; name: string; depth: number; folder: boolean };

/** The rows of the file list: folders first, then files, each by name. */
export function rows(files: Files, closed: ReadonlySet<string>): Row[] {
  type Folder = { folders: Map<string, Folder>; files: string[] };
  const top: Folder = { folders: new Map(), files: [] };
  for (const path of files.keys()) {
    const parts = path.split("/");
    let at = top;
    for (const part of parts.slice(0, -1)) {
      if (!at.folders.has(part)) at.folders.set(part, { folders: new Map(), files: [] });
      at = at.folders.get(part)!;
    }
    at.files.push(parts.at(-1)!);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }) || (a < b ? -1 : 1);
  const result: Row[] = [];
  const walk = (at: Folder, place: string, depth: number) => {
    for (const name of [...at.folders.keys()].sort(byName)) {
      const path = place + name;
      result.push({ path, name, depth, folder: true });
      if (!closed.has(path)) walk(at.folders.get(name)!, path + "/", depth + 1);
    }
    for (const name of at.files.sort(byName)) result.push({ path: place + name, name, depth, folder: false });
  };
  walk(top, "", 0);
  return result;
}

/** Turns "../style.css", as written in pages/about.html, into "style.css". Null if it's not in the project. */
export function resolve(from: string, link: string): string | null {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(link)) return null;
  const clean = link.split(/[?#]/)[0]!;
  if (!clean) return null;
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    // a stray % is part of the name
  }
  const parts = decoded.startsWith("/") ? [] : folderOf(from).split("/").filter(Boolean);
  for (const part of decoded.split("/")) {
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** Bytes become text if they are text. */
export function read(bytes: Uint8Array): Content {
  if (bytes.subarray(0, 8000).includes(0)) return bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return bytes;
  }
}
