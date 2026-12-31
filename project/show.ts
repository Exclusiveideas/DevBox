// Turns any value into the text that console.log shows. It also goes inside the page
// preview, so it can't use anything from outside this function.

export function makeShow() {
  const word = /^[A-Za-z_$][\w$]*$/;
  const most = 100;

  function show(value: unknown, top = false, depth = 0, above: unknown[] = []): string {
    if (typeof value === "string") return top ? value : JSON.stringify(value);
    if (typeof value === "bigint") return `${value}n`;
    if (typeof value === "function") return /^class\b/.test(Function.prototype.toString.call(value)) ? `[class ${value.name || "(no name)"}]` : `[function ${value.name || "(no name)"}]`;
    if (typeof value !== "object" || value === null) return Object.is(value, -0) ? "-0" : String(value);
    if (above.includes(value)) return "[itself]";
    try {
      return object(value, depth, [...above, value]);
    } catch {
      return "[something that can't be shown]";
    }
  }

  function object(value: object, depth: number, above: unknown[]): string {
    if (value instanceof Error) {
      const title = `${value.name}: ${value.message}`;
      const stack = value.stack ?? "";
      if (/^\s+at /m.test(stack) || stack.startsWith(title)) return stack;
      // Firefox and Safari write "name@file:1:2", and leave out what went wrong.
      const calls = stack.split("\n").map((one) => /^(?:async\*)?(.*?)(?:\/<)*@(.+:\d+:\d+)$/.exec(one)).filter((one) => one !== null);
      return [title, ...calls.map(([, name, place]) => (/^[\w$.]+$/.test(name!) && name !== "anonymous" ? `    at ${name} (${place})` : `    at ${place}`))].join("\n");
    }
    if (value instanceof Date) return isNaN(+value) ? "Invalid Date" : value.toISOString();
    if (value instanceof RegExp) return String(value);
    if (value instanceof Promise) return "Promise";
    const page = value as { nodeType?: number; outerHTML?: string };
    if (typeof page.nodeType === "number" && typeof page.outerHTML === "string") return page.outerHTML.slice(0, 300);
    const name = Object.getPrototypeOf(value)?.constructor?.name as string | undefined;
    const inner = (one: unknown) => show(one, false, depth + 1, above);
    if (Array.isArray(value) || ArrayBuffer.isView(value)) {
      const list = value as unknown as ArrayLike<unknown>;
      const label = Array.isArray(value) ? "" : `${name}(${list.length}) `;
      if (depth > 3) return `${label}[…]`;
      const parts: string[] = [];
      for (let n = 0; n < Math.min(list.length, most); n++) parts.push(n in list ? inner(list[n]) : "(empty)");
      return label + wrap("[", parts, list.length - parts.length, "]", depth);
    }
    const isMap = value instanceof Map;
    if (isMap || value instanceof Set) {
      const label = `${name}(${value.size}) `;
      if (depth > 3) return `${label}{…}`;
      const parts: string[] = [];
      for (const one of value as Iterable<unknown>) {
        if (parts.length === most) break;
        parts.push(isMap ? `${inner((one as unknown[])[0])} => ${inner((one as unknown[])[1])}` : inner(one));
      }
      return label + wrap("{ ", parts, value.size - parts.length, " }", depth);
    }
    const label = !name || name === "Object" ? "" : `${name} `;
    if (depth > 3) return `${label}{…}`;
    const keys = Object.keys(value);
    const parts = keys.slice(0, most).map((key) => {
      const about = Object.getOwnPropertyDescriptor(value, key);
      return `${word.test(key) ? key : JSON.stringify(key)}: ${about?.get ? "[getter]" : inner(about?.value)}`;
    });
    return label + wrap("{ ", parts, keys.length - parts.length, " }", depth);
  }

  function wrap(open: string, parts: string[], more: number, close: string, depth: number): string {
    if (more > 0) parts.push(`… ${more} more`);
    if (!parts.length) return open.trim() + close.trim();
    const line = open + parts.join(", ") + close;
    if (line.length <= 76 && !line.includes("\n")) return line;
    const indent = "  ".repeat(depth + 1);
    return `${open.trim()}\n${indent}${parts.join(`,\n${indent}`)}\n${"  ".repeat(depth)}${close.trim()}`;
  }

  function line(values: unknown[]): string {
    const rest = [...values];
    let start = "";
    if (typeof rest[0] === "string" && /%[sdifoOc%]/.test(rest[0]) && rest.length > 1) {
      const pattern = rest.shift() as string;
      start = pattern.replace(/%([sdifoOc%])/g, (all, how: string) => {
        if (how === "%") return "%";
        if (!rest.length) return all;
        const value = rest.shift();
        if (how === "c") return "";
        if (how === "d" || how === "i") return String(Math.trunc(Number(value)));
        return how === "f" ? String(Number(value)) : show(value, how === "s");
      });
      if (!rest.length) return start;
      start += " ";
    }
    return start + rest.map((value) => show(value, true)).join(" ");
  }

  function table(data: unknown): { columns: string[]; rows: string[][]; more: number } | null {
    if (typeof data !== "object" || data === null) return null;
    const all: [string, unknown][] = data instanceof Map ? [...data].map(([key, value]) => [show(key, true), value]) : Object.entries(data);
    if (!all.length) return null;
    const columns: string[] = [];
    let plain = false;
    const kept = all.slice(0, 500);
    for (const [, row] of kept) {
      if (typeof row === "object" && row !== null) {
        for (const key of Object.keys(row)) if (!columns.includes(key) && columns.length < 50) columns.push(key);
      } else plain = true;
    }
    const cell = (row: unknown, key: string) =>
      typeof row === "object" && row !== null && key in row ? show((row as Record<string, unknown>)[key], true) : "";
    return {
      columns: ["", ...columns, ...(plain ? ["value"] : [])],
      rows: kept.map(([key, row]) => [key, ...columns.map((name) => cell(row, name)), ...(plain ? [typeof row === "object" && row !== null ? "" : show(row, true)] : [])]),
      more: all.length - kept.length,
    };
  }

  return { show, line, table };
}
