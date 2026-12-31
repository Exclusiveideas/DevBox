import type { Kind } from "./what-runs.ts";

/** What a running program can tell the page. It comes from code nobody checked, so it's only ever shown as text. */
export type Say =
  | { kind: "out" | "err" | "warn" | "note"; text: string }
  | { kind: "table"; columns: string[]; rows: string[][]; more: number }
  | { kind: "loading"; what: string }
  | { kind: "started" }
  | { kind: "ask"; at: string }
  | { kind: "keep"; key: string; value: string | null }
  | { kind: "go"; to: string }
  | { kind: "end"; ok: boolean };

export type Start = { kind: Exclude<Kind, "page">; path: string; files: Map<string, string | Uint8Array>; input: string };

const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === "string");

export function isSay(value: unknown): value is Say {
  if (typeof value !== "object" || value === null) return false;
  const say = value as Record<string, unknown>;
  switch (say.kind) {
    case "out": case "err": case "warn": case "note": return typeof say.text === "string";
    case "table": return texts(say.columns) && Array.isArray(say.rows) && say.rows.every(texts) && typeof say.more === "number";
    case "loading": return typeof say.what === "string";
    case "ask": return typeof say.at === "string";
    case "keep": return typeof say.key === "string" && (say.value === null || typeof say.value === "string");
    case "go": return typeof say.to === "string";
    case "end": return typeof say.ok === "boolean";
    default: return say.kind === "started";
  }
}
