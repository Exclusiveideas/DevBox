import { diff } from "@codemirror/merge";
import type { Options, Plugin } from "prettier";
import { endingOf } from "../../project/files.ts";

// Lines and spaces, the way most people write each language. What tidies a language is
// only downloaded when someone asks for it.

const parsers: Record<string, string> = {
  js: "babel", mjs: "babel", cjs: "babel", jsx: "babel", ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescript",
  json: "json", html: "html", htm: "html", css: "css", md: "markdown",
};

export const canTidy = (path: string) => endingOf(path) in parsers || /^(py|sql)$/.test(endingOf(path));

type Loaded = { default: Plugin } | Plugin;
const plugin = (loaded: Loaded) => ("default" in loaded ? loaded.default : loaded) as Plugin;

async function plugins(parser: string): Promise<Plugin[]> {
  const estree = import("prettier/plugins/estree") as Promise<Loaded>;
  const babel = import("prettier/plugins/babel") as Promise<Loaded>;
  const css = () => import("prettier/plugins/postcss") as Promise<Loaded>;
  const needs: Promise<Loaded>[] =
    parser === "css" ? [css()]
    : parser === "html" ? [import("prettier/plugins/html"), css(), babel, estree]
    : parser === "markdown" ? [import("prettier/plugins/markdown"), css(), babel, estree]
    : parser === "typescript" ? [import("prettier/plugins/typescript"), estree]
    : [babel, estree];
  return (await Promise.all(needs)).map(plugin);
}

async function tidied(path: string, text: string): Promise<string> {
  const ending = endingOf(path);
  if (ending === "py") {
    const [ruff, { default: address }] = await Promise.all([import("@wasm-fmt/ruff_fmt/web"), import("@wasm-fmt/ruff_fmt/wasm?url")]);
    await ruff.default(address);
    return ruff.format(text, path); // which only exists once it has started
  }
  if (ending === "sql") {
    const { formatDialect, sqlite } = await import("sql-formatter");
    return `${formatDialect(text, { dialect: sqlite, tabWidth: 2 }).trimEnd()}\n`;
  }
  const parser = parsers[ending]!;
  const [{ format }, needs] = await Promise.all([import("prettier/standalone"), plugins(parser)]);
  return format(text, { parser, plugins: needs, printWidth: 100 } satisfies Options);
}

export type Edit = { from: number; to: number; insert: string };

/** What to change to make a file tidy. Small changes in place, so that everyone's cursor stays where it was. */
export async function tidy(path: string, text: string): Promise<Edit[]> {
  const result = await tidied(path, text);
  return diff(text, result, { scanLimit: 2000, timeout: 500 }).map(({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: result.slice(fromB, toB) }));
}
