import { wrongWith } from "../project/files.ts";
import { limits, mostText, type Change } from "./change.ts";
import { isEntry } from "../project/say.ts";
import { mostResult, type Here, type Result } from "./message.ts";

// Changes come from strangers' browsers, so nothing about them is trusted.

const isWhole = (x: unknown, min: number, max: number) => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
const isId = (x: unknown) => typeof x === "string" && /^[a-z0-9]{1,16}:[1-9][0-9]{0,8}$/.test(x);
export const isSite = (x: unknown): x is string => typeof x === "string" && /^[a-z0-9]{1,16}$/.test(x);
export const isRoom = (x: unknown): x is string => typeof x === "string" && /^[a-z0-9]{16}$/.test(x);
const isText = (x: unknown, most: number): x is string => typeof x === "string" && x.length <= most;
const isPath = (x: unknown) => isText(x, 200) && wrongWith(x, new Map()) === null;
const isBeside = (x: unknown) => x === null || (Array.isArray(x) && x.length === 2 && isSite(x[0]) && isWhole(x[1], 1, 1e9));

/** Does this have the shape of a change, with sensible values? */
export function isChange(x: unknown): x is Change {
  if (typeof x !== "object" || x === null) return false;
  const c = x as Record<string, unknown>;
  if (!isSite(c.site) || !isWhole(c.count, 1, 1e8) || !isWhole(c.time, 1, 1e9)) return false;
  switch (c.t) {
    case "file": return isPath(c.path);
    case "title": return isText(c.title, 80);
    case "who": return isText(c.name, 30) && c.name !== "";
    case "ran": return isPath(c.path) && typeof c.ok === "boolean";
  }
  if (!isId(c.on)) return false;
  switch (c.t) {
    case "path": return c.path === null || isPath(c.path);
    case "type": return isBeside(c.at) && (c.side === "left" || (c.side === "right")) && isText(c.text, mostText) && c.text !== "" && !(c.side === "left" && c.at === null);
    case "cut":
      return Array.isArray(c.cut) && c.cut.length > 0 && c.cut.length <= 1000 &&
        c.cut.every((range) => Array.isArray(range) && range.length === 3 && isSite(range[0]) && isWhole(range[1], 1, 1e9) && isWhole(range[2], 1, 1e8));
    case "bytes": return isText(c.data, Math.ceil(limits.bytes / 3) * 4) && /^[A-Za-z0-9+/]*={0,2}$/.test(c.data) && c.data.length % 4 === 0;
  }
  return false;
}

export function isHere(x: unknown): x is Here {
  if (typeof x !== "object" || x === null) return false;
  const { file, from, to } = x as Record<string, unknown>;
  return (file === null || isId(file)) && isBeside(from) && isBeside(to);
}

export function isResult(x: unknown): x is Result {
  if (typeof x !== "object" || x === null) return false;
  const { path, kind, state, ok, took, entries } = x as Record<string, unknown>;
  return isPath(path) && ["page", "js", "py", "sql"].includes(kind as string) && ["running", "asking", "ended", "stopped"].includes(state as string) &&
    typeof ok === "boolean" && isWhole(took, 0, 1e9) && Array.isArray(entries) && entries.every(isEntry) && JSON.stringify(entries).length <= mostResult;
}
