import { compile, Mistake } from "./compile.ts";
import { endingOf } from "./files.ts";

/** Where a file can't be read, and why. `column` counts from 1. */
export type Wrong = { line: number; column: number; message: string };

/** Longer files than this would make typing slow. */
const most = 200_000;

const placeOf = (text: string, at: number) => {
  const before = text.slice(0, at).split("\n");
  return { line: before.length, column: before.at(-1)!.length + 1 };
};

/** The first mistake in a file that would stop it from working, or null. Python is asked separately, as only Python knows. */
export function wrongIn(path: string, text: string): Wrong | null {
  if (!text.trim() || text.length > most) return null;
  const ending = endingOf(path);
  if (/^([cm]?[jt]s|[jt]sx)$/.test(ending)) return script(path, text);
  if (ending === "json") return json(text);
  if (ending === "css") return braces(text);
  return null;
}

function script(path: string, text: string): Wrong | null {
  let first: Mistake | null = null;
  // An old kind of script allows a few things that a module doesn't, and the other way round.
  for (const modules of ["keep", "require"] as const) {
    try {
      compile(path, text, { modules, guard: false, await: true });
      return null;
    } catch (error) {
      if (!(error instanceof Mistake)) return null;
      first ??= error;
    }
  }
  return { line: first!.line, column: first!.column, message: first!.message };
}

function json(text: string): Wrong | null {
  try {
    JSON.parse(text);
    return null;
  } catch (error) {
    const { message } = error as Error;
    // Each browser says where in its own way, and Safari doesn't say.
    const [, line, column] = /line (\d+) column (\d+)/.exec(message) ?? [];
    const [, at] = /position (\d+)/.exec(message) ?? [];
    const place = line ? { line: Number(line), column: Number(column) } : at ? placeOf(text, Number(at)) : /end of/i.test(message) ? placeOf(text, text.length) : { line: 1, column: 1 };
    return { ...place, message: /\/\/|\/\*/.test(text.split("\n")[place.line - 1] ?? "") ? "JSON can't have comments" : "This isn't valid JSON from here on" };
  }
}

/** A style with a brace too few takes everything after it along. */
function braces(text: string): Wrong | null {
  const open: number[] = [];
  for (const { 0: found, index } of text.matchAll(/\/\*[^]*?(?:\*\/|$)|"(?:\\[^]|[^"\\\n])*"?|'(?:\\[^]|[^'\\\n])*'?|url\([^)]*\)|\\[^]|[{}]/g)) {
    if (found === "{") open.push(index);
    else if (found === "}" && open.pop() === undefined) return { ...placeOf(text, index), message: "This } closes nothing" };
  }
  return open.length ? { ...placeOf(text, open.at(-1)!), message: "This { is never closed" } : null;
}
