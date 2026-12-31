import { endingOf, folderOf, resolve, type Files } from "./files.ts";

export type Kind = "page" | "js" | "py" | "sql";
export type Target = { path: string; kind: Kind };

export function kindOf(path: string): Kind | null {
  const ending = endingOf(path);
  if (ending === "html" || ending === "htm") return "page";
  if (/^([cm]?[jt]s|[jt]sx)$/.test(ending)) return "js";
  if (ending === "py") return "py";
  return ending === "sql" ? "sql" : null;
}

const asText = (files: Files, path: string) => {
  const content = files.get(path);
  return typeof content === "string" ? content : "";
};

/** Every script that a page loads, and every file those scripts import. */
function scriptsOf(files: Files, page: string): Set<string> {
  const seen = new Set<string>();
  const visit = (path: string | null) => {
    const real = path && findModule(files, path);
    if (!real || seen.has(real)) return;
    seen.add(real);
    for (const [, link] of asText(files, real).matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) visit(resolve(real, link!));
  };
  const html = asText(files, page);
  for (const [, , link] of html.matchAll(/<script\b[^>]*?\bsrc\s*=\s*(["']?)([^"'\s>]+)\1/gi)) visit(resolve(page, link!));
  for (const [, link] of html.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) visit(resolve(page, link!));
  return seen;
}

/** Imports may leave out the ending: "./shapes" finds shapes.ts, or shapes/index.js. */
export function findModule(files: Files, path: string): string | null {
  if (files.has(path)) return path;
  const endings = [".js", ".ts", ".jsx", ".tsx", ".mjs", ".json"];
  for (const ending of endings) if (files.has(path + ending)) return path + ending;
  // TypeScript people write "./shapes.js" and mean shapes.ts.
  const swapped = path.replace(/\.js(x?)$/, ".ts$1");
  if (swapped !== path && files.has(swapped)) return swapped;
  for (const ending of endings) if (files.has(`${path}/index${ending}`)) return `${path}/index${ending}`;
  return null;
}

/** What the Run button runs while this file is open. */
export function whatRuns(files: Files, open: string | null, last: Target | null): Target | null {
  const target = (path: string): Target => ({ path, kind: kindOf(path)! });
  const pages = [...files.keys()].filter((path) => kindOf(path) === "page").sort((a, b) => nearness(b, open) - nearness(a, open) || a.localeCompare(b));
  if (open && files.has(open)) {
    const kind = kindOf(open);
    if (kind === "js") {
      const page = pages.find((path) => scriptsOf(files, path).has(open));
      return target(page ?? open);
    }
    if (kind) return target(open);
    if (/^(css|svg|png|jpe?g|gif|webp)$/.test(endingOf(open)) && pages[0]) return target(pages[0]);
  }
  if (last && files.has(last.path)) return last;
  for (const name of ["index.html", "main.py", "main.ts", "main.js", "index.ts", "index.js", "main.sql"]) if (files.has(name)) return target(name);
  const first = pages[0] ?? [...files.keys()].sort().find(kindOf);
  return first ? target(first) : null;
}

/** index.html beside the open file comes first, then any page beside it, then index.html at the top. */
function nearness(page: string, open: string | null): number {
  const index = /(^|\/)index\.html?$/.test(page) ? 1 : 0;
  if (open && folderOf(page) === folderOf(open)) return 4 + index;
  return folderOf(page) === "" ? 2 + index : index;
}
